import { NextResponse } from 'next/server';

export const runtime = 'nodejs';

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const imdbId = searchParams.get('imdb_id')?.trim();
  const season = searchParams.get('season')?.trim();
  const episode = searchParams.get('episode')?.trim();

  if (!imdbId || !season || !episode) {
    return NextResponse.json({ error: 'Missing parameters' }, { status: 400 });
  }
  if (!/^tt\d+$/.test(imdbId) || !/^\d+$/.test(season) || !/^\d+$/.test(episode)) {
    return NextResponse.json({ error: 'Invalid parameters' }, { status: 400 });
  }

  try {
    const baseUrl = (process.env.NEXT_PUBLIC_INTRODB_API_URL || "https://api.introdb.app").replace(/\/$/, '');
    const query = new URLSearchParams({ imdb_id: imdbId, season, episode });
    const url = `${baseUrl}/segments?${query.toString()}`;
    const response = await fetch(url, {
      headers: {
        'Accept': 'application/json',
        'User-Agent': 'NuvioMedia/1.0',
      },
      next: { revalidate: 3600 },
    });

    if (!response.ok) {
      return NextResponse.json(
        { error: `IntroDB API responded with status: ${response.status}` }, 
        { status: response.status }
      );
    }

    const data = await response.json();
    return NextResponse.json(data);
  } catch (error) {
    console.error('IntroDB Proxy Error:', error);
    return NextResponse.json({ error: 'Failed to fetch skip segments' }, { status: 500 });
  }
}
