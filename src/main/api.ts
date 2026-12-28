export class ApiError extends Error {
  constructor(
    // 0 means the server was never reached, so the request is worth repeating.
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
export type Fetch = (
  url: string,
  init: {
    method: string;
    headers: Record<string, string>;
    body?: string | Buffer;
    signal: AbortSignal;
  },
) => Promise<Response>;
export class Api {
  constructor(
    private send: Fetch,
    readonly server: string,
    readonly token: string | null = null,
  ) {}
  with(token: string) {
    return new Api(this.send, this.server, token);
  }
  async call<T>(path: string, input?: unknown, timeout = 20000): Promise<T> {
    let response: Response;
    try {
      response = await this.send(`${this.server}/api/secure/${path}`, {
        method: input === undefined ? "GET" : "POST",
        headers: {
          ...(input === undefined
            ? {}
            : { "Content-Type": "application/json" }),
          ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}),
        },
        body: input === undefined ? undefined : JSON.stringify(input),
        signal: AbortSignal.timeout(timeout),
      });
    } catch {
      throw new ApiError(
        0,
        "The assessment server can’t be reached. Check your internet connection.",
      );
    }
    let data: unknown;
    try {
      data = await response.json();
    } catch {
      throw new ApiError(
        response.status >= 500 ? 0 : response.status,
        "The assessment server sent an unexpected reply. Try again.",
      );
    }
    if (!response.ok)
      throw new ApiError(
        response.status,
        (data as { error?: string }).error || "The request failed. Try again.",
      );
    return data as T;
  }
  async upload(
    url: string,
    direct: boolean,
    bytes: Buffer,
    mime: string,
  ): Promise<void> {
    let response: Response;
    try {
      response = await this.send(direct ? url : `${this.server}${url}`, {
        method: "PUT",
        headers: {
          "Content-Type": mime,
          // The bucket URL is already signed. Our token stays with our server.
          ...(direct ? {} : { Authorization: `Bearer ${this.token}` }),
        },
        body: bytes,
        signal: AbortSignal.timeout(120000),
      });
    } catch {
      throw new ApiError(0, "Upload interrupted.");
    }
    await response.arrayBuffer().catch(() => {});
    if (!response.ok)
      // An expired or refused upload URL is replaced by asking for a new one.
      throw new ApiError(0, `Upload failed (${response.status}).`);
  }
}
