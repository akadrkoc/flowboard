export { default } from "next-auth/middleware";

export const config = {
  matcher: [
    // Board sayfalarını koru, login/register ve API route'larını hariç tut
    "/((?!login|register|api|_next/static|_next/image|favicon.ico).*)",
  ],
};
