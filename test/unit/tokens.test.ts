import { describe, expect, it } from 'vitest';
import { faceOf, imageOf, profileOf } from '@/lib/tokens';

describe('token faces', () => {
  it('keeps an https image and drops CoinGecko\'s "missing" placeholder, plain http and junk', () => {
    expect(imageOf('https://coin-images.coingecko.com/coins/images/1/large/goat.png?1730')).toBe('https://coin-images.coingecko.com/coins/images/1/large/goat.png?1730');
    expect(imageOf('https://assets.geckoterminal.com/missing.png')).toBeNull();
    expect(imageOf('missing.png')).toBeNull();
    expect(imageOf('http://example.com/a.png')).toBeNull();
    expect(imageOf('javascript:alert(1)')).toBeNull();
    expect(imageOf(null)).toBeNull();
    expect(imageOf('')).toBeNull();
  });

  it('reads name, symbol and image, blank as null', () => {
    expect(faceOf({ name: 'Goatseus Maximus', symbol: 'GOAT', image_url: 'https://x.example/g.png' })).toEqual({ name: 'Goatseus Maximus', symbol: 'GOAT', imageUrl: 'https://x.example/g.png' });
    expect(faceOf({ name: '  ', symbol: undefined, image_url: 'missing.png' })).toEqual({ name: null, symbol: null, imageUrl: null });
    expect(faceOf(null)).toEqual({ name: null, symbol: null, imageUrl: null });
  });
});

describe('token profiles', () => {
  // Shaped like CoinGecko's on-chain token info attributes (the SDK's InfoGetResponse.Data.Attributes).
  const attrs = {
    name: 'Example', symbol: 'EX', image_url: 'https://x.example/e.png', description: ' A token. ',
    websites: ['https://example.com', 'ftp://nope', ''], twitter_handle: '@example', telegram_handle: 'example_chat',
    holders: { count: 1234, distribution_percentage: { top_10: '20' } }, mint_authority: null, freeze_authority: 'AqqyVxcy26YKrgi8xNzytxJ5ritCyVgpgpDgyD2A16Pg',
    developer_holding_percentage: '1.5', developer_address: 'D', gt_score: 50,
  };

  it('keeps what a page shows: links, handles without @, holders, authorities, developer holding', () => {
    expect(profileOf(attrs)).toEqual({
      name: 'Example', symbol: 'EX', imageUrl: 'https://x.example/e.png', description: 'A token.',
      websites: ['https://example.com/'], twitter: 'example', telegram: 'example_chat', holders: 1234,
      mintAuthority: null, freezeAuthority: 'AqqyVxcy26YKrgi8xNzytxJ5ritCyVgpgpDgyD2A16Pg', developerHoldingPct: 1.5,
    });
  });

  it('reads authorities given as "no", "yes" or an address, and leaves them unknown when missing', () => {
    const auth = (mint_authority: unknown, freeze_authority: unknown) => {
      const p = profileOf({ name: 'X', mint_authority, freeze_authority })!;
      return [p.mintAuthority, p.freezeAuthority];
    };
    expect(auth('no', 'No')).toEqual([null, null]);
    expect(auth('yes', 'AqqyVxcy26YKrgi8xNzytxJ5ritCyVgpgpDgyD2A16Pg')).toEqual(['someone', 'AqqyVxcy26YKrgi8xNzytxJ5ritCyVgpgpDgyD2A16Pg']);
    // Not an address and not a yes/no: shown as unknown rather than printed as if it were a wallet.
    expect(auth('null', 'Fr3e')).toEqual([null, undefined]);
    expect(auth(undefined, '')).toEqual([undefined, undefined]);
    expect(auth(null, null)).toEqual([null, null]);
  });

  it('keeps only websites a browser can open, so a bad entry by the token creator cannot break the page', () => {
    const p = profileOf({ name: 'X', websites: ['https://', 'http://exa mple.com', 'https://[::1', 'javascript:alert(1)', 'https://ok.example/a b', 'https://good.example'] })!;
    expect(p.websites).toEqual(['https://ok.example/a%20b', 'https://good.example/']);
    for (const w of p.websites) expect(() => new URL(w).hostname).not.toThrow();
  });

  it('is null without attributes and tolerates missing fields', () => {
    expect(profileOf(null)).toBeNull();
    expect(profileOf({ name: 'Bare' })).toMatchObject({ name: 'Bare', websites: [], holders: null, developerHoldingPct: null });
  });
});
