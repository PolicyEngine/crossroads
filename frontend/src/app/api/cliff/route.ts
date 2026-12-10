import { NextRequest, NextResponse } from 'next/server';
import { backendUrl } from '@/lib/backend';

export async function POST(request: NextRequest) {
  const url = backendUrl('cliff');
  if (!url) {
    return NextResponse.json(
      { error: 'Backend not configured. Set CROSSROADS_API_URL.' },
      { status: 503 },
    );
  }

  try {
    const body = await request.json();
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || result.error) {
      // Validation messages from the backend are written for people; pass them on.
      return NextResponse.json(
        { error: result.error || 'Backend request failed' },
        { status: response.status >= 400 ? response.status : 500 },
      );
    }
    return NextResponse.json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to calculate cliff analysis';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
