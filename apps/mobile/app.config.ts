import fs from 'fs';
import path from 'path';
import type { ConfigContext, ExpoConfig } from 'expo/config';

interface BrandConfig {
  displayName: string;
  shortName: string;
  slug: string;
  domain: string;
  defaultServerUrl: string;
  scheme: string;
  bundleId: string;
  workerName: string;
  r2BucketName: string;
  tagline: string;
}

const DEFAULT_BRAND: BrandConfig = {
  displayName: 'xclip.lol',
  shortName: 'xclip',
  slug: 'xclip',
  domain: 'xclip.lol',
  defaultServerUrl: 'https://xclip.lol',
  scheme: 'xclip',
  bundleId: 'lol.xclip.app',
  workerName: 'xclip-lol',
  r2BucketName: 'xclip-blobs',
  tagline: 'Instant encrypted clipboard between desktop and iPhone',
};

function resolveAppVersion(input: {
  baseVersion: string;
  appVersionOverride?: string | null;
  milestonePatch?: string | number | null;
}): string {
  const override = input.appVersionOverride?.trim();
  if (override) {
    return override.replace(/^v/i, '');
  }
  const parts = input.baseVersion.trim().replace(/^v/i, '').split('.');
  const major = Number.parseInt(parts[0] ?? '1', 10);
  const minor = Number.parseInt(parts[1] ?? '0', 10);
  const basePatch = Number.parseInt(parts[2] ?? '0', 10);
  const safeMajor = Number.isFinite(major) && major >= 0 ? major : 1;
  const safeMinor = Number.isFinite(minor) && minor >= 0 ? minor : 0;
  let patch = Number.isFinite(basePatch) && basePatch >= 0 ? basePatch : 0;

  if (
    input.milestonePatch !== undefined &&
    input.milestonePatch !== null &&
    input.milestonePatch !== ''
  ) {
    const num = Number.parseInt(String(input.milestonePatch).trim(), 10);
    if (Number.isFinite(num) && num >= 0) {
      patch = Math.max(patch, num);
    }
  }
  return `${safeMajor}.${safeMinor}.${patch}`;
}

function resolveBuildNumber(buildNumberEnv?: string | null): string {
  if (!buildNumberEnv) return '1';
  const trimmed = buildNumberEnv.trim();
  if (/^\d+$/.test(trimmed) && Number.parseInt(trimmed, 10) > 0) {
    return String(Number.parseInt(trimmed, 10));
  }
  return '1';
}

function readBrandConfig(): BrandConfig {
  try {
    const brandPath = path.resolve(__dirname, '../../brand.config.json');
    const raw = fs.readFileSync(brandPath, 'utf8');
    return { ...DEFAULT_BRAND, ...(JSON.parse(raw) as Partial<BrandConfig>) };
  } catch {
    return DEFAULT_BRAND;
  }
}

function readPackageVersion(): string {
  try {
    const pkgPath = path.resolve(__dirname, './package.json');
    const raw = fs.readFileSync(pkgPath, 'utf8');
    const parsed = JSON.parse(raw) as { version?: string };
    return parsed.version ?? '1.0.0';
  } catch {
    return '1.0.0';
  }
}

export default ({ config }: ConfigContext): ExpoConfig => {
  const brand = readBrandConfig();
  const baseVersion = readPackageVersion();
  const appVersion = resolveAppVersion({
    baseVersion,
    appVersionOverride: process.env.APP_VERSION,
    milestonePatch: process.env.MILESTONE_PATCH,
  });
  const buildNumber = resolveBuildNumber(process.env.BUILD_NUMBER);

  return {
    ...config,
    name: brand.displayName,
    slug: brand.slug,
    version: appVersion,
    scheme: brand.scheme,
    orientation: 'default',
    userInterfaceStyle: 'dark',
    icon: './assets/icon.png',
    backgroundColor: '#000000',
    ios: {
      supportsTablet: false,
      bundleIdentifier: brand.bundleId,
      buildNumber,
      backgroundColor: '#000000',
      infoPlist: {
        NSCameraUsageDescription: `Scan QR codes to pair your ${brand.displayName} vault`,
        NSFaceIDUsageDescription: `Unlock your encrypted ${brand.displayName} clipboard vault`,
        NSPhotoLibraryUsageDescription: 'Pick and save synced images',
        NSPhotoLibraryAddUsageDescription: 'Pick and save synced images',
        ITSAppUsesNonExemptEncryption: false,
      },
    },
    plugins: [
      'expo-router',
      [
        'expo-splash-screen',
        {
          image: './assets/splash-icon.png',
          imageWidth: 200,
          resizeMode: 'contain',
          backgroundColor: '#000000',
        },
      ],
      'expo-secure-store',
      [
        'expo-local-authentication',
        {
          faceIDPermission: `Unlock your encrypted ${brand.displayName} clipboard vault`,
        },
      ],
      [
        'expo-image-picker',
        {
          photosPermission: 'Pick and save synced images',
        },
      ],
      [
        'expo-media-library',
        {
          photosPermission: 'Pick and save synced images',
          savePhotosPermission: 'Pick and save synced images',
          isAccessMediaLocationEnabled: false,
        },
      ],
    ],
    experiments: {
      typedRoutes: true,
    },
    extra: {
      brand,
      appVersion,
      buildNumber,
      milestonePatch: process.env.MILESTONE_PATCH ?? '0',
    },
  };
};
