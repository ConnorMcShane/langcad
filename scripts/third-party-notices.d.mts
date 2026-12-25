// Types for scripts/third-party-notices.mjs, so TypeScript code (the licence test and the Licences page) can import it.

export interface LicenceFile {
  readonly file: string;
  readonly text: string;
}

export interface ShippedPackage {
  readonly name: string;
  readonly version: string;
  readonly dir: string;
}

export interface NoticePackage {
  readonly name: string;
  readonly version: string;
  readonly licence: string;
  readonly homepage: string | null;
  readonly repository: string | null;
  readonly files: readonly LicenceFile[];
}

export interface NoticeComponentFile extends LicenceFile {
  readonly label: string;
}

export interface NoticeComponent {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly licence: string;
  readonly shipped: boolean;
  readonly where: string;
  readonly notice: string;
  readonly sources: readonly string[];
  readonly note?: string;
  readonly files: readonly NoticeComponentFile[];
}

export interface NoticeData {
  readonly packages: readonly NoticePackage[];
  readonly components: readonly NoticeComponent[];
}

export interface PackageException {
  readonly name: string;
  readonly version: string;
  readonly licence: string;
  readonly reason: string;
}

export interface ComponentException {
  readonly id: string;
  readonly licence: string;
  readonly reason: string;
}

export interface LicencePolicy {
  readonly allowedLicences: readonly string[];
  readonly packageExceptions: readonly PackageException[];
  readonly componentExceptions: readonly ComponentException[];
}

export const ROOT: string;
export const NOTICE_FILE: string;
export const DATA_FILE: string;
export const SHIPPED_WORKSPACES: readonly string[];
export const NOT_IN_THE_APP: Readonly<Record<string, string>>;
export function readPolicy(): LicencePolicy;
export function readComponents(): unknown[];
export function productName(): string;
export function findPackageDir(name: string, fromDir: string): string;
export function shippedPackages(): ShippedPackage[];
export function declaredLicence(pkg: { license?: unknown; licenses?: unknown }): string;
export function describePackage(p: ShippedPackage): NoticePackage;
export function licenceAllowed(expression: string | null | undefined, allowed: readonly string[]): boolean;
export function policyProblems(data: NoticeData, policy: LicencePolicy): string[];
export function buildData(): NoticeData;
export function renderNotices(data: NoticeData, product?: string): string;
export function writeFiles(): NoticeData;
