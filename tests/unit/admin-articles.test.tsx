// @vitest-environment jsdom
// Admin > Articles: the automatic-writing settings, the AI generator, the article list and the editor.
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  callWorker: vi.fn(), deleteArticle: vi.fn(), getArticleSettings: vi.fn(), listArticles: vi.fn(), saveArticle: vi.fn(), saveArticleSettings: vi.fn(),
  EMPTY: { title: '', slug: '', keyword: '', seoTitle: '', description: '', excerpt: '', body: '', imageUrl: '', imageAlt: '', category: '', videoUrl: '' },
}))
vi.mock('../../src/lib/articles', () => ({
  callWorker: (...a: unknown[]) => h.callWorker(...a), deleteArticle: (...a: unknown[]) => h.deleteArticle(...a), getArticleSettings: () => h.getArticleSettings(), listArticles: () => h.listArticles(),
  saveArticle: (...a: unknown[]) => h.saveArticle(...a), saveArticleSettings: (...a: unknown[]) => h.saveArticleSettings(...a), EMPTY_ARTICLE: h.EMPTY,
}))
import Articles from '../../src/pages/admin/Articles'
import { MAX_QUEUE } from '../../src/shared/articles'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
let root: Root | null = null
let host: HTMLDivElement | null = null
const mount = async () => { host = document.createElement('div'); document.body.append(host); root = createRoot(host); await act(async () => { root!.render(<Articles />) }) }
const unmount = () => { act(() => root?.unmount()); host?.remove(); root = null; host = null }
const text = () => host!.textContent ?? ''
const q = <T extends Element = HTMLElement>(s: string) => host!.querySelector<T>(s)
const qa = <T extends Element = HTMLElement>(s: string) => [...host!.querySelectorAll<T>(s)]
const click = async (el: Element | null) => { await act(async () => { (el as HTMLElement).click() }) }
const button = (label: string) => qa<HTMLButtonElement>('button').find((b) => b.textContent?.includes(label)) ?? null
const type = async (el: Element | null, value: string) => {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype
  await act(async () => { Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value); el!.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true })) })
}
const alerts = () => qa('[role="alert"]').map((e) => e.textContent)
const day = { toDate: () => new Date(2026, 5, 10) }
const art = (o = {}) => ({ id: 'a1', title: 'How to hire a handyman', slug: 'hire-a-handyman', status: 'published', source: 'ai', wordCount: 950, createdAt: day, publishedAt: day, ...o })
const settings = (o = {}) => ({ mode: 'draft', everyDays: 1, perDay: 2, perTitle: 1, topics: ['How to choose a lawn mowing service', 'Gutter cleaning before winter | gutter cleaning | x2'], ...o })

beforeEach(() => {
  for (const f of [h.callWorker, h.deleteArticle, h.getArticleSettings, h.listArticles, h.saveArticle, h.saveArticleSettings]) f.mockReset()
  h.listArticles.mockResolvedValue([art(), art({ id: 'a2', title: 'Draft piece', slug: 'draft-piece', status: 'draft', source: 'manual', wordCount: 300, publishedAt: undefined })]); h.getArticleSettings.mockResolvedValue(settings()); h.saveArticleSettings.mockResolvedValue(undefined)
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})
afterEach(() => { unmount(); vi.restoreAllMocks() })

describe('Articles list', () => {
  it('lists each article with its address, source, word count and status', async () => {
    await mount(); expect(text()).toContain('المقالات (2)'); expect(text()).toContain('/blog/hire-a-handyman'); expect(text()).toContain('مسودة بالذكاء الاصطناعي'); expect(text()).toContain('مكتوب يدويًا'); expect(qa('a[href="/blog/hire-a-handyman"]')).toHaveLength(1); expect(qa('a[href="/blog/draft-piece"]')).toHaveLength(0)
  })
  it('filters by published and draft with counts', async () => {
    await mount(); const tabs = qa('[role="tab"]'); expect(tabs.map((t) => t.textContent)).toEqual(['الكل (2)', 'منشور (1)', 'مسودة (1)']); await click(tabs[1]); expect(qa('ul.divide-y li')).toHaveLength(1); expect(text()).toContain('How to hire a handyman'); await click(tabs[2]); expect(qa('ul.divide-y li')).toHaveLength(1); expect(qa('ul.divide-y li')[0].textContent).toContain('Draft piece')
  })
  it('says there are no articles yet', async () => { h.listArticles.mockResolvedValue([]); await mount(); expect(text()).toContain('لا توجد مقالات بعد') })
  it('shows an error when the articles cannot be loaded', async () => { h.listArticles.mockRejectedValueOnce(new Error('denied')); await mount(); expect(alerts()).toContain('denied') })
})

describe('Automatic articles (settings)', () => {
  it('loads the settings and the topic list, and shows how many articles that is and for how long', async () => {
    await mount(); expect(q<HTMLTextAreaElement>('#art-topics')!.value).toBe('How to choose a lawn mowing service\nGutter cleaning before winter | gutter cleaning | x2'); expect(text()).toContain('2 عنوانًا في القائمة = 3 مقالًا'); expect(text()).toContain('تكفي القائمة نحو 2 أيام')
  })
  it('keeps Save off until something changes, and "Write now" off while there are unsaved changes or the mode is off', async () => {
    await mount(); expect(button('حفظ الإعدادات')!.disabled).toBe(true); expect(button('كتابة مقال الآن')!.disabled).toBe(false)
    await type(q('#art-per'), '3'); expect(button('حفظ الإعدادات')!.disabled).toBe(false); expect(button('كتابة مقال الآن')!.disabled).toBe(true); unmount()
    h.getArticleSettings.mockResolvedValue(settings({ mode: 'off' })); await mount(); expect(button('كتابة مقال الآن')!.disabled).toBe(true)
  })
  it('warns about auto-publishing without review, and explains the quality checks', async () => {
    await mount(); await type(q('#art-mode'), 'publish'); expect(alerts().join('')).toContain('ينشر نصًا من الذكاء الاصطناعي'); await type(q('#art-mode'), 'checked'); expect(text()).toContain('900 كلمة فأكثر'); expect(alerts().join('')).not.toContain('ينشر نصًا')
  })
  it('flags lines that are too short to be a title', async () => {
    await mount(); await type(q('#art-topics'), 'How to choose a lawn mowing service\nabc'); expect(text()).toContain('1 أسطر غير صالحة')
  })
  it('saves the topic lines; restarting the list progress only when the first topic changed', async () => {
    await mount(); await type(q('#art-per'), '3'); await click(button('حفظ الإعدادات')); expect(h.saveArticleSettings).toHaveBeenLastCalledWith(expect.objectContaining({ perDay: 3, topics: ['How to choose a lawn mowing service', 'Gutter cleaning before winter | gutter cleaning | x2'] }), false); expect(text()).toContain('تم الحفظ.')
    await type(q('#art-topics'), 'A brand new first topic here\nGutter cleaning before winter | gutter cleaning | x2'); await click(button('حفظ الإعدادات')); expect(h.saveArticleSettings.mock.calls.at(-1)![1]).toBe(true)
  })
  it('refuses a list longer than the queue allows', async () => {
    await mount(); await type(q('#art-topics'), Array.from({ length: MAX_QUEUE + 2 }, (_, i) => `Topic number ${i} about lawns`).join('\n')); await click(button('حفظ الإعدادات')); expect(alerts().join('')).toContain(`القائمة تتسع لـ ${MAX_QUEUE}`); expect(h.saveArticleSettings).not.toHaveBeenCalled()
  })
  it('shows an error when saving fails', async () => { h.saveArticleSettings.mockRejectedValueOnce(new Error('denied')); await mount(); await type(q('#art-per'), '3'); await click(button('حفظ الإعدادات')); expect(alerts()).toContain('denied') })
  it('"Write now" reports a draft, a published article, a stopped mode or any other reason', async () => {
    await mount()
    h.callWorker.mockResolvedValueOnce({ ran: true, title: 'T1', published: false }); await click(button('كتابة مقال الآن')); expect(h.callWorker).toHaveBeenCalledWith('/articles/run-now', {}); expect(text()).toContain('المقال “T1” حُفظ كمسودة')
    h.callWorker.mockResolvedValueOnce({ ran: true, title: 'T2', published: true }); await click(button('كتابة مقال الآن')); expect(text()).toContain('المقال “T2” نُشر')
    h.callWorker.mockResolvedValueOnce({ ran: false, reason: 'off' }); await click(button('كتابة مقال الآن')); expect(text()).toContain('اختر وضعًا غير'); h.callWorker.mockResolvedValueOnce({ ran: false, reason: 'quota' }); await click(button('كتابة مقال الآن')); expect(text()).toContain('لم يُكتب شيء: quota')
    h.callWorker.mockRejectedValueOnce(new Error('Worker answered 500')); await click(button('كتابة مقال الآن')); expect(alerts()).toContain('Worker answered 500')
  })
  it('shows the last error, the last published article and the last run', async () => {
    h.getArticleSettings.mockResolvedValue(settings({ lastError: 'AI quota', lastPublishedSlug: 'last-one', lastPublishedTitle: 'Last one', lastPublishedAt: day, lastRunAt: day })); await mount()
    expect(text()).toContain('فشل آخر تشغيل تلقائي: AI quota'); expect(q<HTMLAnchorElement>('a[href="/blog/last-one"]')!.textContent).toBe('Last one'); expect(text()).toContain('آخر محاولة من الجدول')
  })
  it('says the schedule has not run yet', async () => { await mount(); expect(text()).toContain('الجدول لم يعمل بعد') })
  it('shows an error instead of the panel when the settings cannot be loaded', async () => { h.getArticleSettings.mockRejectedValueOnce(new Error('denied')); await mount(); expect(q('#art-topics')).toBeNull(); expect(alerts()).toContain('denied') })
})

describe('AI generator', () => {
  const angle = (o = {}) => ({ title: 'Angle one title', keyword: 'angle one', intent: 'how-to', ...o })
  it('needs a topic of 3 characters before searching for angles', async () => {
    await mount(); expect(button('البحث عن زوايا')!.disabled).toBe(true); await type(q('#gen-topic'), 'ab'); expect(button('البحث عن زوايا')!.disabled).toBe(true); await type(q('#gen-topic'), 'lawn'); expect(button('البحث عن زوايا')!.disabled).toBe(false)
  })
  it('suggests angles (similar ones start unticked, with a warning), lets the admin edit them, then writes only the ticked ones', async () => {
    h.callWorker.mockResolvedValueOnce({ angles: [angle(), angle({ title: 'Too close', keyword: 'close', similarTo: ['Existing post'] })] }); await mount(); await type(q('#gen-topic'), 'lawn'); await type(q('#gen-count'), '2'); await click(button('البحث عن زوايا'))
    expect(h.callWorker).toHaveBeenCalledWith('/articles/angles', { topic: 'lawn', count: 2 }); expect(text()).toContain('قريب جدًا من: Existing post'); const boxes = qa<HTMLInputElement>('.rounded-xl input[type="checkbox"]'); expect(boxes.map((b) => b.checked)).toEqual([true, false])
    await type(q('[aria-label="عبارة البحث"]'), 'Lawn Care'); expect(q<HTMLInputElement>('[aria-label="عبارة البحث"]')!.value).toBe('lawn care')
    h.callWorker.mockResolvedValueOnce({ title: 'Angle one title', slug: 'angle-one', published: false }); await click(button('كتابة المقالات المختارة'))
    expect(h.callWorker).toHaveBeenLastCalledWith('/articles/generate', { title: 'Angle one title', keyword: 'lawn care', intent: 'how-to', publish: false }); expect(text()).toContain('تم الحفظ:'); expect(text()).toContain('(مسودة)'); expect(q('.rounded-xl')).toBeNull()
  })
  it('can publish straight away: the button and the result say so, with the public address', async () => {
    h.callWorker.mockResolvedValueOnce({ angles: [angle()] }); await mount(); await type(q('#gen-topic'), 'lawn'); await click(button('البحث عن زوايا')); await click(qa('input[type="checkbox"]').at(-1)!)
    expect(button('كتابة المقالات المختارة ونشرها')).not.toBeNull(); h.callWorker.mockResolvedValueOnce({ title: 'Angle one title', slug: 'angle-one', published: true }); await click(button('كتابة المقالات المختارة ونشرها'))
    expect(h.callWorker.mock.calls.at(-1)![1]).toMatchObject({ publish: true }); expect(text()).toContain('تم النشر على الموقع:'); expect(text()).toContain(`${window.location.origin}/blog/angle-one`)
  })
  it('writes the ticked angles one by one, and stops at the first error', async () => {
    h.callWorker.mockResolvedValueOnce({ angles: [angle(), angle({ title: 'Second angle', keyword: 'second' }), angle({ title: 'Third angle', keyword: 'third' })] }); await mount(); await type(q('#gen-topic'), 'lawn'); await click(button('البحث عن زوايا'))
    h.callWorker.mockResolvedValueOnce({ title: 'Angle one title', slug: 'a1', published: false }).mockRejectedValueOnce(new Error('AI is busy')); await click(button('كتابة المقالات المختارة'))
    expect(h.callWorker.mock.calls.filter((c) => c[0] === '/articles/generate')).toHaveLength(2); expect(alerts()).toContain('AI is busy'); expect(text()).toContain('Angle one title')
  })
  it('shows an error when searching for angles fails', async () => { h.callWorker.mockRejectedValueOnce(new Error('offline')); await mount(); await type(q('#gen-topic'), 'lawn'); await click(button('البحث عن زوايا')); expect(alerts()).toContain('offline') })
})

describe('Article editor', () => {
  const open = async () => { await mount(); await click(qa<HTMLButtonElement>('button').find((b) => b.textContent === 'كتابة مقال') ?? null) } // exact match: "كتابة مقال الآن" is another button
  it('opens empty for a new article, and the back button returns to the list (reloading it)', async () => {
    await open(); expect(q<HTMLInputElement>('#a-title')!.value).toBe(''); expect(button('حذف')).toBeNull(); const calls = h.listArticles.mock.calls.length; await click(button('→ كل المقالات')); expect(q('#a-title')).toBeNull(); expect(h.listArticles.mock.calls.length).toBe(calls + 1)
  })
  it('opens an existing article filled in, with the public link for a published one', async () => {
    h.listArticles.mockResolvedValue([art({ body: 'Body text', keyword: 'hire a handyman' })]); await mount(); await click(button('تعديل')); expect(q<HTMLInputElement>('#a-title')!.value).toBe('How to hire a handyman'); expect(q<HTMLTextAreaElement>('#a-body')!.value).toBe('Body text'); expect(q<HTMLAnchorElement>('a[href="/blog/hire-a-handyman"]')!.textContent).toBe('عرض الصفحة المنشورة'); expect(button('إعادته إلى المسودات')).not.toBeNull()
  })
  it('builds the address from the search phrase until the admin edits it, and cleans a typed one', async () => {
    await open(); await type(q('#a-kw'), 'Lawn Mowing Tips'); expect(q<HTMLInputElement>('#a-slug')!.value).toMatch(/^lawn-mowing-tips/); await type(q('#a-slug'), 'My Own Slug!'); expect(q<HTMLInputElement>('#a-slug')!.value).toBe('my-own-slug-'); await type(q('#a-kw'), 'different phrase'); expect(q<HTMLInputElement>('#a-slug')!.value).toBe('my-own-slug-')
  })
  it('refuses to save without a title of 8 characters, or with a bad address', async () => {
    await open(); await type(q('#a-title'), 'Short'); await click(button('حفظ')); expect(alerts().join('')).toContain('اكتب عنوانًا أولًا'); await type(q('#a-title'), 'A long enough title'); await type(q('#a-slug'), 'ab'); await click(button('حفظ')); expect(alerts().join('')).toContain('الرابط يقبل حروفًا'); expect(h.saveArticle).not.toHaveBeenCalled()
  })
  it('saves a new article and then keeps editing the same one', async () => {
    h.saveArticle.mockResolvedValue('new1'); await open(); await type(q('#a-title'), 'A long enough title'); await type(q('#a-kw'), 'long enough title'); await click(button('حفظ')); expect(h.saveArticle).toHaveBeenLastCalledWith(null, expect.objectContaining({ title: 'A long enough title' })); expect(text()).toContain('تم الحفظ.')
    await click(button('حفظ')); expect(h.saveArticle.mock.calls.at(-1)![0]).toBe('new1'); expect(button('حذف')).not.toBeNull()
  })
  it('publishes (saving first and asking the worker), then offers to move it back to drafts', async () => {
    h.saveArticle.mockResolvedValue('new1'); h.callWorker.mockResolvedValue({}); await open(); await type(q('#a-title'), 'A long enough title'); await type(q('#a-kw'), 'long enough title'); await click(button('حفظ ونشر'))
    expect(h.callWorker).toHaveBeenCalledWith('/articles/publish', { id: 'new1', publish: true }); expect(text()).toContain('تم النشر.'); expect(q('.rounded-full, span')).not.toBeNull(); await click(button('إعادته إلى المسودات')); expect(h.callWorker).toHaveBeenLastCalledWith('/articles/publish', { id: 'new1', publish: false }); expect(text()).toContain('تمت إعادته إلى المسودات.')
  })
  it('shows the server\'s message when publishing fails', async () => { h.saveArticle.mockResolvedValue('new1'); h.callWorker.mockRejectedValue(new Error('Bing is down')); await open(); await click(button('حفظ ونشر')); expect(alerts()).toContain('Bing is down') })
  it('deletes only after confirmation, then returns to the list', async () => {
    h.listArticles.mockResolvedValue([art()]); h.deleteArticle.mockResolvedValue(undefined); await mount(); await click(button('تعديل')); const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    await click(button('حذف')); expect(h.deleteArticle).not.toHaveBeenCalled(); confirm.mockReturnValue(true); await click(button('حذف')); expect(h.deleteArticle).toHaveBeenCalledWith('a1'); expect(q('#a-title')).toBeNull()
  })
  it('previews the formatted text, and goes back to editing', async () => {
    await open(); await type(q('#a-body'), '## A heading\n\nSome **bold** words.'); await click(button('معاينة')); expect(q('.post h2')!.textContent).toBe('A heading'); expect(q('.post strong')!.textContent).toBe('bold'); expect(q('#a-body')).toBeNull(); await click(button('تعديل'))
    expect(q('#a-body')).not.toBeNull()
  })
  it('previews safely: a script typed into the text is not run or kept as a tag', async () => {
    await open(); await type(q('#a-body'), '<script>window.__hacked = 1</script>\n\n<img src=x onerror="window.__hacked = 2">'); await click(button('معاينة')); expect(q('.post script')).toBeNull(); expect(q('.post img')).toBeNull(); expect((window as unknown as { __hacked?: number }).__hacked).toBeUndefined()
  })
  it('finds free photos, lets the admin pick one, and can add two inside the text', async () => {
    h.callWorker.mockResolvedValue({ photos: [{ imageUrl: 'https://images.pexels.com/1.jpg', imageAlt: 'one' }, { imageUrl: 'https://images.pexels.com/2.jpg', imageAlt: 'two' }, { imageUrl: 'https://images.pexels.com/3.jpg', imageAlt: 'three' }] }); await open(); await type(q('#a-title'), 'A long enough title'); await type(q('#a-body'), '## Intro\n\nPara one.\n\n## Section A\n\nPara two.\n\n## Section B\n\nPara three.')
    await click(button('البحث عن صور مجانية')); expect(h.callWorker).toHaveBeenCalledWith('/articles/images', { query: 'A long enough title' }); await click(q('[aria-label="استخدام الصورة: two"]')); expect(q<HTMLInputElement>('#a-imgurl')!.value).toBe('https://images.pexels.com/2.jpg'); expect(q<HTMLInputElement>('#a-alt')!.value).toBe('two')
    await click(button('إضافة صورتين داخل نص المقال')); expect(q<HTMLTextAreaElement>('#a-body')!.value).toContain('https://images.pexels.com/1.jpg'); expect(q<HTMLTextAreaElement>('#a-body')!.value).toContain('https://images.pexels.com/3.jpg'); expect(q<HTMLTextAreaElement>('#a-body')!.value).not.toContain('2.jpg') // 2 is already the cover
  })
  it('suggests a category from the title and search phrase, and lets the admin choose one', async () => {
    await open(); expect(button('اقتراح تصنيف')).toBeNull(); await type(q('#a-title'), 'How to mow your lawn this spring'); const suggest = button('اقتراح تصنيف'); await click(suggest); expect(q<HTMLSelectElement>('#a-cat')!.value).not.toBe('')
  })
  it('shows the checks before publishing, with passes and warnings', async () => {
    await open(); const list = q('#a-chk')!.parentElement!; expect(list.querySelectorAll('li').length).toBeGreaterThan(3); expect(list.textContent).toContain('⚠️'); expect(list.querySelector('.sr-only')!.textContent).toMatch(/نجح|راجع/)
  })
})
