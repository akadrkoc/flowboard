import { NextResponse } from "next/server";
import { CLIENT_IP_HEADER, readClientIp } from "@/lib/clientIp";
import { connectDB } from "@/lib/mongodb";
import { User } from "@/models/User";
import { AUDIT_ACTIONS, logSecurityEvent } from "@/graphql/securityAudit";
import {
  hashPassword,
  normalizeEmail,
  validateEmail,
  validateName,
  validatePassword,
} from "@/lib/password";
import { rateLimit, retryAfterSeconds, sweepExpired } from "@/lib/rateLimit";

const REGISTER_LIMIT = { limit: 10, windowMs: 60 * 60_000 };
const MONGO_DUPLICATE_KEY = 11000;

function isJsonRequest(request: Request): boolean {
  const mediaType = request.headers.get("content-type")?.split(";")[0];
  return mediaType?.trim().toLowerCase() === "application/json";
}

/** Browsers always send Origin on cross-site POSTs; other clients may omit it. */
function isForeignOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  return origin !== null && origin !== new URL(process.env.NEXTAUTH_URL!).origin;
}

function emailTakenResponse() {
  return NextResponse.json(
    { error: "An account with this email already exists" },
    { status: 409 }
  );
}

export async function POST(request: Request) {
  try {
    if (!isJsonRequest(request)) {
      return NextResponse.json(
        { error: "Content-Type must be application/json" },
        { status: 415 }
      );
    }
    if (isForeignOrigin(request)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const body = await request.json();
    const name = typeof body.name === "string" ? body.name : "";
    const email = typeof body.email === "string" ? body.email : "";
    const password = typeof body.password === "string" ? body.password : "";

    const nameError = validateName(name);
    if (nameError) {
      return NextResponse.json({ error: nameError }, { status: 400 });
    }

    const emailError = validateEmail(email);
    if (emailError) {
      return NextResponse.json({ error: emailError }, { status: 400 });
    }

    const passwordError = validatePassword(password);
    if (passwordError) {
      return NextResponse.json({ error: passwordError }, { status: 400 });
    }

    // Checked after the cheap validation so typos do not use up attempts, but
    // before the database lookup and bcrypt.
    sweepExpired();
    const ip = readClientIp(request.headers.get(CLIENT_IP_HEADER));
    const limitResult = rateLimit(`register:${ip}`, REGISTER_LIMIT);
    if (!limitResult.ok) {
      return NextResponse.json(
        { error: "Too many attempts. Please try again later." },
        {
          status: 429,
          headers: { "Retry-After": String(retryAfterSeconds(limitResult)) },
        }
      );
    }

    const normalizedEmail = normalizeEmail(email);

    await connectDB();

    const existingUser = await User.findOne({ email: normalizedEmail }).lean();
    if (existingUser) return emailTakenResponse();

    const passwordHash = await hashPassword(password);

    const user = await User.create({
      email: normalizedEmail,
      name: name.trim(),
      passwordHash,
      provider: "credentials",
    });

    await logSecurityEvent({
      actorId: user._id.toString(),
      action: AUDIT_ACTIONS.REGISTERED,
    });
    return NextResponse.json({ ok: true }, { status: 201 });
  } catch (err) {
    // Two simultaneous registrations can both pass the lookup above; the unique
    // index then rejects the second one.
    if ((err as { code?: unknown } | null)?.code === MONGO_DUPLICATE_KEY) {
      return emailTakenResponse();
    }
    console.error("[register] failed:", err);
    return NextResponse.json(
      { error: "Unable to create account" },
      { status: 500 }
    );
  }
}
