import type { NextAuthOptions } from "next-auth";
import CredentialsProvider from "next-auth/providers/credentials";
import { connectDB } from "@/lib/mongodb";
import { User } from "@/models/User";
import { CLIENT_IP_HEADER, readClientIp } from "@/lib/clientIp";
import {
  MAX_EMAIL_LENGTH,
  normalizeEmail,
  verifyPassword,
} from "@/lib/password";
import { rateLimit, resetRateLimit, sweepExpired } from "@/lib/rateLimit";

const SESSION_MAX_AGE = parseInt(
  process.env.SESSION_MAX_AGE_SECONDS || "604800",
  10
);

const LOGIN_WINDOW_MS = 15 * 60_000;
const LOGIN_LIMIT_PER_IP = 50;
const LOGIN_FAILURES_PER_ACCOUNT_AND_IP = 10;

/**
 * Counts this attempt and throws when a limit is reached. Attempts are counted
 * up front, not after bcrypt, so parallel requests cannot slip past the limit;
 * a successful login then clears the returned key.
 *
 * There is deliberately no limit on the email alone: anyone could use it to lock
 * somebody else out.
 */
function consumeLoginAttempt(ip: string, email: string): string {
  sweepExpired();
  const accountKey = `login-fail:${ip}:${email}`;
  const allowed =
    rateLimit(`login-ip:${ip}`, {
      limit: LOGIN_LIMIT_PER_IP,
      windowMs: LOGIN_WINDOW_MS,
    }).ok &&
    rateLimit(accountKey, {
      limit: LOGIN_FAILURES_PER_ACCOUNT_AND_IP,
      windowMs: LOGIN_WINDOW_MS,
    }).ok;

  // The login page shows a specific message for this code.
  if (!allowed) throw new Error("RATE_LIMITED");
  return accountKey;
}

export const authOptions: NextAuthOptions = {
  secret: process.env.NEXTAUTH_SECRET,
  providers: [
    CredentialsProvider({
      name: "credentials",
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Password", type: "password" },
      },
      async authorize(credentials, req) {
        const email = credentials?.email;
        const password = credentials?.password;
        if (!email || !password) return null;
        if (email.length > MAX_EMAIL_LENGTH) return null;

        const normalizedEmail = normalizeEmail(email);
        const ip = readClientIp(req.headers?.[CLIENT_IP_HEADER]);
        const accountKey = consumeLoginAttempt(ip, normalizedEmail);

        try {
          await connectDB();

          const user = await User.findOne({
            email: normalizedEmail,
          }).select("+passwordHash");

          // Runs bcrypt even without a user, so timing does not reveal accounts.
          const valid = await verifyPassword(password, user?.passwordHash);
          if (!user || !valid) return null;

          resetRateLimit(accountKey);

          return {
            id: user._id.toString(),
            email: user.email,
            name: user.name,
            image: user.image ?? undefined,
          };
        } catch (err) {
          console.error("[auth] authorize failed:", err);
          return null;
        }
      },
    }),
  ],
  session: {
    strategy: "jwt",
    maxAge: SESSION_MAX_AGE,
  },
  jwt: {
    maxAge: SESSION_MAX_AGE,
  },
  pages: {
    signIn: "/login",
  },
  callbacks: {
    async jwt({ token, user }) {
      if (user?.id) {
        token.userId = user.id;
        return token;
      }

      if (token.userId) {
        try {
          await connectDB();
          const dbUser = await User.findById(token.userId as string).lean();
          if (!dbUser) {
            delete token.userId;
          }
        } catch (err) {
          console.error("[auth] jwt callback failed:", err);
          delete token.userId;
        }
      }

      return token;
    },

    async session({ session, token }) {
      if (session.user && token.userId) {
        (session.user as Record<string, unknown>).id = token.userId;
      }
      return session;
    },
  },
};
