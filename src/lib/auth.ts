import type { NextAuthOptions } from "next-auth";
import CredentialsProvider from "next-auth/providers/credentials";
import { connectDB } from "@/lib/mongodb";
import { User } from "@/models/User";
import {
  normalizeEmail,
  verifyPassword,
} from "@/lib/password";

const SESSION_MAX_AGE = parseInt(
  process.env.SESSION_MAX_AGE_SECONDS || "604800",
  10
);

export const authOptions: NextAuthOptions = {
  secret: process.env.NEXTAUTH_SECRET,
  providers: [
    CredentialsProvider({
      name: "credentials",
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Password", type: "password" },
      },
      async authorize(credentials) {
        const email = credentials?.email;
        const password = credentials?.password;
        if (!email || !password) return null;

        try {
          await connectDB();

          const user = await User.findOne({
            email: normalizeEmail(email),
          }).select("+passwordHash");

          if (!user?.passwordHash) return null;

          const valid = await verifyPassword(password, user.passwordHash);
          if (!valid) return null;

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
