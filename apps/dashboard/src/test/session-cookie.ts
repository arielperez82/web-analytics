import { encode } from "next-auth/jwt";

/** The value of the cookie a viewer holds after signing in, for tests of builds that have no development login. */
export const sessionCookie = ({ email, secret }: { readonly email: string; readonly secret: string }): Promise<string> =>
  encode({ token: { email, signIn: crypto.randomUUID() }, secret });
