export interface SignedUrlOptions {
  expiresInSeconds: number;
  filename?: string;
  contentType?: string;
}

export interface StorageAdapter {
  putObject(key: string, data: Buffer, contentType: string): Promise<void>;
  getObject(key: string): Promise<Buffer>;
  deleteObject(key: string): Promise<void>;
  /** Produces a short-lived URL usable without an app session, e.g. to hand
   * to a browser <a href> or an external CPA download link. The caller MUST
   * have already authorized the request before calling this. */
  getSignedDownloadUrl(key: string, opts: SignedUrlOptions): Promise<string>;
}
