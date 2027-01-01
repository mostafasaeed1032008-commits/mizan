import { desc } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { getDb, mobileDevices } from '@/db';
import { isAuthenticatedRequest } from '@/lib/auth';

export async function GET() {
  if (!(await isAuthenticatedRequest())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const db = getDb();
    const rows = await db
      .select({
        id: mobileDevices.id,
        label: mobileDevices.label,
        platform: mobileDevices.platform,
        appVersion: mobileDevices.appVersion,
        policyVersion: mobileDevices.policyVersion,
        shieldVersion: mobileDevices.shieldVersion,
        lastSeenAt: mobileDevices.lastSeenAt,
        lastHeartbeatAt: mobileDevices.lastHeartbeatAt,
        protectionStatus: mobileDevices.protectionStatus,
        metadataJson: mobileDevices.metadataJson,
        revokedAt: mobileDevices.revokedAt,
        createdAt: mobileDevices.createdAt,
      })
      .from(mobileDevices)
      .orderBy(desc(mobileDevices.createdAt));

    return NextResponse.json({ devices: rows });
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
