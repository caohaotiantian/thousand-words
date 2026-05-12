/**
 * architecture-beta static icon set (design D15).
 *
 * Enumerates every icon name the `architecture-beta` converter
 * recognises. Each name MUST correspond to a placeholder SVG asset
 * shipped under `public/icons/<name>.svg`; the m2d converter emits
 * `shape=image;image=/icons/<name>.svg;...` for any service/group whose
 * icon name appears here. Names not in this list fall back to a generic
 * rectangle and emit a `notes[]` entry per D15.
 *
 * Coverage requirement: this list must include every icon used in the
 * `__fixtures__/m2d/*.mmd` fixtures PLUS Mermaid's common-vendor
 * baseline (`server`, `database`, `disk`, `cloud`, `internet`). The
 * total count is capped at 30 to keep the static bundle small; the
 * v1 enumeration sits at 8.
 */
export const ARCHITECTURE_ICONS = [
  // D15 common-vendor baseline.
  'server',
  'database',
  'disk',
  'cloud',
  'internet',
  // Additional names referenced by A5 fixtures.
  'cache',
  'service',
  'queue',
] as const satisfies ReadonlyArray<string>;

export type ArchitectureIconName = (typeof ARCHITECTURE_ICONS)[number];

/**
 * Whether `name` is in the static icon set. m2d uses this for the
 * known-vs-unknown branch (unknown ⇒ generic rectangle + notes entry).
 */
export function isKnownIcon(name: string): name is ArchitectureIconName {
  return (ARCHITECTURE_ICONS as ReadonlyArray<string>).includes(name);
}
