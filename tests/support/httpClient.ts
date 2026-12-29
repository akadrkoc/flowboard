/** A minimal browser stand-in: keeps cookies and one fixed client IP. */
export class HttpClient {
  private cookies = new Map<string, string>();

  constructor(
    private readonly baseUrl: string,
    /** Sent as X-Forwarded-For; the server under test trusts one proxy. */
    private readonly ip: string
  ) {}

  get cookieHeader(): string {
    return [...this.cookies].map(([name, value]) => `${name}=${value}`).join("; ");
  }

  async request(path: string, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers(init.headers);
    if (this.cookies.size > 0) headers.set("Cookie", this.cookieHeader);
    if (!headers.has("X-Forwarded-For")) headers.set("X-Forwarded-For", this.ip);

    const res = await fetch(this.baseUrl + path, {
      redirect: "manual",
      ...init,
      headers,
    });
    for (const cookie of res.headers.getSetCookie()) {
      const [pair] = cookie.split(";");
      const separator = pair.indexOf("=");
      this.cookies.set(pair.slice(0, separator), pair.slice(separator + 1));
    }
    return res;
  }

  postJson(path: string, body: unknown, headers: Record<string, string> = {}) {
    return this.request(path, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
    });
  }

  register(email: string, password: string) {
    return this.postJson("/api/auth/register", { name: "Test User", email, password });
  }

  async login(email: string, password: string): Promise<Response> {
    const { csrfToken } = await (await this.request("/api/auth/csrf")).json();
    return this.request("/api/auth/callback/credentials", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ email, password, csrfToken, json: "true" }),
    });
  }

  /** Accepts the newest invitation; returns the ID of that board. */
  async acceptInvitation(): Promise<string> {
    const { data } = await this.graphql(`{ myInvitations { id } }`);
    const { id } = data.myInvitations.at(-1);
    const answer = await this.graphql(
      `mutation { acceptInvitation(invitationId: "${id}") { id } }`
    );
    return answer.data.acceptInvitation.id;
  }

  async graphql(query: string, variables?: Record<string, unknown>) {
    return (await this.postJson("/api/graphql", { query, variables })).json();
  }
}
