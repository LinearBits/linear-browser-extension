export declare const DEFAULT_PACKAGED_ZIP: string;
export declare const PRODUCTION_TRUSTED_ORIGINS: readonly string[];

export declare function defaultProductionOrigins(referenceOrigin: string): string[];

export declare function resolveConfiguredOrigins(
  rawOrigins: string | undefined,
  publicOrigin: string | undefined,
  referenceOrigin: string,
): string[] | null;

export declare function renderCaptureOriginsScript(
  trustedOrigins: readonly string[],
  options?: { trustLoopback?: boolean },
): string;

export declare function customizeCreatorsZip(options: {
  sourceZip?: string;
  outputPath: string;
  trustedOrigins?: string | undefined;
  publicAppUrl?: string | undefined;
}): Promise<{
  outputPath: string;
  trustedOrigins: string[] | null;
  homepageUrl: string;
}>;
