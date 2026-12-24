import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it } from 'vitest';
import { config, proxy } from './proxy';

const SECRET = 'a'.repeat(40);
const call = (headers: Record<string, string> = {}) => proxy(new NextRequest('http://127.0.0.1:3000/boutique', { headers }));

describe('accès réservé au reverse proxy', () => {
  afterEach(() => { delete process.env.PROXY_SHARED_SECRET; });

  it('laisse tout passer sans secret configuré (développement)', () => {
    expect(call().status).toBe(200);
  });

  it('refuse un accès direct et un mauvais secret, accepte le proxy', () => {
    process.env.PROXY_SHARED_SECRET = SECRET;
    expect(call().status).toBe(403);
    expect(call({ 'x-rsa-proxy': 'b'.repeat(40) }).status).toBe(403);
    expect(call({ 'x-rsa-proxy': SECRET.slice(1) }).status).toBe(403);
    expect(call({ 'x-rsa-proxy': SECRET }).status).toBe(200);
  });

  it('exclut seulement la sonde de vie et les images relues par l’optimiseur', () => {
    const matcher = new RegExp(`^${config.matcher[0]!}$`);
    expect(matcher.test('/api/health/live')).toBe(false);
    expect(matcher.test('/brand/logo-rsa.png')).toBe(false);
    expect(matcher.test('/api/media/public/produits/photo.webp')).toBe(false);
    expect(matcher.test('/api/health')).toBe(true);
    expect(matcher.test('/admin')).toBe(true);
    expect(matcher.test('/connexion')).toBe(true);
    expect(matcher.test('/_next/image')).toBe(true);
    expect(matcher.test('/brandt')).toBe(true);
  });
});
