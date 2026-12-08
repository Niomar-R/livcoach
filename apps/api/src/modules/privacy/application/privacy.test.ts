import { describe, expect, it } from 'vitest';
import { buildSummaryHtml, escapeHtml } from './summary-html.js';
import { createZip, readZip, ZipTooLargeError } from './zip.js';
import { zipSafeName } from './export-runner.js';

describe('zip', () => {
  it('schrijft en leest bestanden terug (deflate en store), met UTF-8-namen en CRC-controle', () => {
    const zip = createZip([
      { name: 'data.json', data: Buffer.from('{"a":1}'.repeat(100)) },
      { name: 'documenten/001-één.pdf', data: Buffer.from([1, 2, 3, 250]), method: 'store' },
    ]);
    const files = readZip(zip);
    expect([...files.keys()]).toEqual(['data.json', 'documenten/001-één.pdf']);
    expect(files.get('data.json')?.toString()).toBe('{"a":1}'.repeat(100));
    expect([...(files.get('documenten/001-één.pdf') ?? [])]).toEqual([1, 2, 3, 250]);
  });
  it('weigert onveilige of dubbele namen', () => {
    for (const name of ['../x', '/abs', 'a/../b', 'a\\b', 'a\u0000b']) {
      expect(() => createZip([{ name, data: Buffer.from('x') }]), name).toThrow();
    }
    expect(() =>
      createZip([
        { name: 'a', data: Buffer.from('x') },
        { name: 'a', data: Buffer.from('y') },
      ]),
    ).toThrow();
  });
  it('een beschadigde ZIP wordt herkend', () => {
    const zip = createZip([{ name: 'a', data: Buffer.from('hallo'), method: 'store' }]);
    zip[zip.indexOf(Buffer.from('hallo'))] = 0x58;
    expect(() => readZip(zip)).toThrow(/CRC/);
  });
  it('te groot geeft ZipTooLargeError', () => {
    const big = Buffer.alloc(60 * 1024 * 1024, 7);
    expect(() =>
      createZip([
        { name: 'a', data: big, method: 'store' },
        { name: 'b', data: big, method: 'store' },
      ]),
    ).toThrow(ZipTooLargeError);
  });
  it('bestandsnamen in de ZIP zijn veilig', () => {
    expect(zipSafeName('../../etc/passwd', 'x')).toBe('passwd');
    expect(zipSafeName('a:b*c?.pdf', 'x')).toBe('a_b_c_.pdf');
    expect(zipSafeName(null, 'document')).toBe('document');
    expect(zipSafeName('..', 'document')).toBe('document');
  });
});

describe('samenvatting.html', () => {
  it('escapet alles en bevat geen script', () => {
    const html = buildSummaryHtml({
      exportedAt: '2030-01-01T00:00:00Z',
      sections: {
        client: { firstName: '<script>alert(1)</script>', note: '"quote" & \'apos\'' },
        goals: [{ description: '<img src=x onerror=alert(1)>' }],
      },
      documentPaths: [{ title: '</li><script>x</script>', path: null }],
    });
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('&quot;quote&quot; &amp; &#39;apos&#39;');
    expect(html).toContain("default-src 'none'");
  });
  it('escapeHtml', () => {
    expect(escapeHtml('<a href="x">&`')).toBe('&lt;a href=&quot;x&quot;&gt;&amp;&#96;');
  });
});
