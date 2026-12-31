import { NextResponse } from 'next/server';
import { isAuthenticatedRequest } from '@/lib/auth';
import { createPairingCode } from '@/lib/mobile-auth';

export async function POST() {
  if (!(await isAuthenticatedRequest())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const result = await createPairingCode();
    return NextResponse.json(result, { status: 201 });
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
