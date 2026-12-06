import { NextResponse } from 'next/server';
import { getVapidDiagnostics } from '@/lib/push';

/**
 * Public VAPID metadata for the service worker's `pushsubscriptionchange` handler.
 * Only the public key is exposed; the private key never leaves the server.
 */
export async function GET() {
  const vapid = getVapidDiagnostics();
  return NextResponse.json({
    configured: vapid.configured,
    publicKey: vapid.publicKey,
  });
}
