import { copyText } from '../../src/ui/copyText.js';

afterEach(() => vi.unstubAllGlobals());

function handlers() {
  return { onCopied: vi.fn(), onFailed: vi.fn() };
}

describe('copyText', () => {
  it('writes inside the call and reports success once the clipboard answers', async () => {
    const writeText = vi.fn().mockResolvedValue();
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    const h = handlers();
    copyText('link', h);
    expect(writeText).toHaveBeenCalledWith('link');
    expect(h.onCopied).not.toHaveBeenCalled();
    await Promise.resolve();
    expect(h.onCopied).toHaveBeenCalledTimes(1);
    expect(h.onFailed).not.toHaveBeenCalled();
  });

  /* Reported before copyText returns, so the fallback can show in the same
     render as the click. */
  it.each([
    ['no navigator', undefined],
    ['no clipboard', {}],
    ['no writeText', { clipboard: {} }],
  ])('fails synchronously with %s', (_, nav) => {
    vi.stubGlobal('navigator', nav);
    const h = handlers();
    copyText('link', h);
    expect(h.onFailed).toHaveBeenCalledWith(new Error('Clipboard API unavailable'));
    expect(h.onCopied).not.toHaveBeenCalled();
  });

  it('fails synchronously when writeText throws', () => {
    const error = new Error('No activation');
    vi.stubGlobal('navigator', {
      clipboard: {
        writeText: () => {
          throw error;
        },
      },
    });
    const h = handlers();
    copyText('link', h);
    expect(h.onFailed).toHaveBeenCalledWith(error);
  });

  it('fails with the rejection when writeText rejects', async () => {
    const error = new Error('Denied');
    vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn().mockRejectedValue(error) } });
    const h = handlers();
    copyText('link', h);
    expect(h.onFailed).not.toHaveBeenCalled();
    await Promise.resolve();
    await Promise.resolve();
    expect(h.onFailed).toHaveBeenCalledWith(error);
    expect(h.onCopied).not.toHaveBeenCalled();
  });
});
