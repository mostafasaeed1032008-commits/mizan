export interface SupabasePublicConfig {
  url: string;
  publishableKey: string;
  ownerEmail: string;
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function getSupabasePublicConfig(): SupabasePublicConfig | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim();
  const ownerEmail = process.env.MIZAN_OWNER_EMAIL;

  if (!url || !publishableKey || !ownerEmail) {
    return null;
  }

  return { url, publishableKey, ownerEmail: normalizeEmail(ownerEmail) };
}

export function isSupabaseAuthEnabled(): boolean {
  return process.env.MIZAN_AUTH_PROVIDER === 'supabase' && getSupabasePublicConfig() !== null;
}

export function isMizanOwnerEmail(email: string | null | undefined): boolean {
  const config = getSupabasePublicConfig();
  return Boolean(config && email && normalizeEmail(email) === config.ownerEmail);
}
