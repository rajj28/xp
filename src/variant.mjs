/**
 * src/variant.mjs - T1 interface stubs
 */

export class VariantError extends Error {
  constructor(message) {
    super(message);
    this.name = 'VariantError';
  }
}

export function parseVariant(value, { cwd = process.cwd() } = {}) {
  // Stub - tests inject real implementation
  return { env: {}, args: [], vars: {}, files: {}, unknownKeys: [] };
}

export function applyVariant(cmd, variant, { cwd = process.cwd() } = {}) {
  // Stub - tests inject real implementation
  return { cmd, env: variant.env || {}, files: [], warnings: [] };
}