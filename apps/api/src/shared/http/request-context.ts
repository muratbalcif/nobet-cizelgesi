export interface RequestContext {
  readonly requestId: string;
  readonly correlationId: string;
}

export interface RequestWithContext extends RequestContext {
  readonly method: string;
  readonly route?: { readonly path?: string };
  readonly baseUrl?: string;
  readonly path?: string;
}
