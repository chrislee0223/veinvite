import { NextRequest, NextResponse } from 'next/server';

import { isDedicatedQaHost, isQaStudioAccessAllowed } from '@/qa/access';
import { readAutoVote } from '@/lib/vebetter/autoVote';
import { readBallot } from '@/lib/vebetter/ballot';

/** Public chain facts for the voting trial. The QA host has no application API or database. */
export async function GET(request: NextRequest) {
  const host = request.headers.get('x-forwarded-host') ?? request.headers.get('host');
  if (!isQaStudioAccessAllowed(host) && !isDedicatedQaHost(host)) return new NextResponse('Not Found', { status: 404 });
  const wallet = request.nextUrl.searchParams.get('wallet') ?? '';
  if (!/^0x[0-9a-fA-F]{40}$/.test(wallet)) return NextResponse.json({ error: 'wallet' }, { status: 400 });
  const [ballot, autoVote] = await Promise.all([readBallot(wallet), readAutoVote(wallet)]);
  return NextResponse.json({ ballot, autoVote }, { headers: { 'Cache-Control': 'no-store' } });
}
