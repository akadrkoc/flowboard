import { withAuth } from "next-auth/middleware";

export const proxy = withAuth({
  callbacks: {
    // The user ID is removed from the cookie once a session was ended.
    authorized: ({ token }) => Boolean(token?.userId),
  },
});

export const config = {
  matcher: [
    // Board sayfalarını koru, login/register ve API route'larını hariç tut
    "/((?!login|register|api|_next/static|_next/image|favicon.ico).*)",
  ],
};
