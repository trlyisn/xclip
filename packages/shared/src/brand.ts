import brandJson from '../../../brand.config.json';

export interface BrandConfig {
  readonly displayName: string;
  readonly shortName: string;
  readonly slug: string;
  readonly domain: string;
  readonly defaultServerUrl: string;
  readonly scheme: string;
  readonly bundleId: string;
  readonly workerName: string;
  readonly r2BucketName: string;
  readonly tagline: string;
}

export const BRAND: BrandConfig = brandJson satisfies BrandConfig;
