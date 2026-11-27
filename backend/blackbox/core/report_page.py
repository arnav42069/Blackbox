"""Playwright renderer for approved, in-memory copies of public training reports."""
from __future__ import annotations

import asyncio
import re
import secrets
import subprocess
from pathlib import Path
from urllib.parse import urlsplit

from playwright.async_api import ElementHandle, Route, async_playwright


# Documents run in an opaque origin. Controls may update the local DOM using inline JS.
_CSP = ("default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; "
        "connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'; "
        "sandbox allow-scripts")
_SELECTABLE = "button,[role=button],a[href],input[type=text],input[type=search],input:not([type]),textarea"
_DESCRIBE = """element => {
  if (!element.isConnected || element.matches(':disabled,[aria-disabled=true]') ||
      element.closest('[hidden],[aria-hidden=true],[inert]')) return null;
  const type = element.type || '';
  const tag = element.localName;
  const normalize = s => (s || '').replace(/\\s+/g, ' ').trim().slice(0, 180);
  const label = normalize(element.getAttribute('aria-label') ||
      [...(element.labels || [])].map(l => l.innerText).join(' ') ||
      element.innerText || element.placeholder || element.getAttribute('title'));
  if (!label) return null;
  if (tag === 'a') {
    const href = new URL(element.href, document.URL), current = new URL(document.URL);
    if (href.origin !== current.origin || href.username || href.password || element.download ||
        element.hasAttribute('download') || (element.target && element.target !== '_self')) return null;
    return {kind:'link', label, href:href.href};
  }
  if (tag === 'input' || tag === 'textarea') {
    if (!['text','search','textarea'].includes(type) || element.readOnly ||
        /password|secret|token|credential|credit.card|one.time|otp/i.test(
          [label, element.name, element.id, element.autocomplete].join(' '))) return null;
    return {kind:'textbox', label};
  }
  if (tag === 'button' && element.form && type !== 'button') return null;
  return {kind:'button', label};
}"""
_DOM = """() => {
 const shown = el => el.checkVisibility({visibilityProperty:true}) &&
                       !el.closest('[hidden],[aria-hidden=true],[inert]');
 const text = el => (el.innerText || '').trim().slice(0,240);
 const dom = [...document.querySelectorAll('h1,h2,h3,p,li,summary,caption,th,td,label,button,a')]
   .filter(shown).slice(0,64).map(el=>({tag:el.localName, text:text(el)}));
 const tables = [...document.querySelectorAll('table')].filter(shown).slice(0,4).map(t=>({
   caption:t.caption ? text(t.caption):'', rows:[...t.rows].filter(shown).slice(0,24)
   .map(r=>[...r.cells].filter(shown).slice(0,8).map(el=>text(el).slice(0,120)))
 }));
 return {text:(document.body?.innerText || '').slice(0,16000), dom, tables};
}"""


def _sandbox_args():
    """Mount the distribution Chromium runtime, its ELF dependencies and fonts only."""
    binary = Path('/usr/lib/chromium/chromium')
    if not binary.is_file() or not Path('/usr/bin/bwrap').is_file():
        raise ValueError('Local report rendering needs Arch Chromium and bubblewrap.')
    args = ['--unshare-all', '--unshare-net', '--die-with-parent', '--new-session',
            '--proc', '/proc', '--dev', '/dev', '--size', str(128 * 1024**2), '--tmpfs', '/tmp',
            '--size', str(32 * 1024**2), '--tmpfs', '/home', '--dir', '/home/report',
            '--ro-bind', str(binary.parent), str(binary.parent)]
    # Resolve only trusted distribution binaries. The sandbox has no host /etc, home,
    # /run, system sockets, mounted disks or system-wide /usr/share tree.
    dependencies = set()
    for exe in (binary, binary.with_name('chrome_crashpad_handler')):
        libs = subprocess.run(['/usr/bin/ldd', str(exe)], capture_output=True, text=True,
                              timeout=5, check=True, env={'PATH':'/usr/bin', 'LC_ALL':'C'})
        for line in libs.stdout.splitlines():
            if 'not found' in line:
                raise ValueError('Chromium has an unavailable runtime dependency.')
            for path in re.findall(r'(?:^|\s)(/[^\s()]+)', line):
                if Path(path).is_file():
                    dependencies.add(path)
    for path in sorted(dependencies):
        args += ['--ro-bind', path, path]
    for folder in ('/etc/fonts', '/usr/share/fonts', '/usr/share/fontconfig'):
        if Path(folder).is_dir():
            args += ['--ro-bind', folder, folder]
    return args + ['--clearenv', '--setenv', 'HOME', '/home/report', '--setenv', 'LANG', 'C.UTF-8',
                   '--chdir', '/tmp', '--', str(binary), '--disable-setuid-sandbox',
                   '--headless=new', '--disable-gpu', '--disable-dev-shm-usage', '--no-first-run',
                   '--disable-extensions', '--disable-background-networking', '--disable-sync',
                   '--disable-crash-reporter', '--disable-breakpad', '--remote-debugging-pipe',
                   '--user-data-dir=/tmp/report-profile', 'about:blank']


class ReportPage:
    """One isolated Chromium, with control handles replaced on every observation."""

    def __init__(self):
        self._driver = self._browser = self._context = self._page = None
        self._allow_load: tuple[str, str] | None = None
        self._url = ''
        self._controls: dict[str, tuple[ElementHandle, dict]] = {}

    async def _route(self, route: Route):
        request = route.request
        if (self._allow_load and request.method == 'GET' and request.is_navigation_request()
                and request.url == self._allow_load[0] and request.frame == self._page.main_frame):
            _, html = self._allow_load
            self._allow_load = None
            await route.fulfill(status=200, headers={'Content-Type':'text/html; charset=utf-8',
                                'Content-Security-Policy':_CSP, 'Referrer-Policy':'no-referrer'}, body=html)
        else:
            await route.abort('blockedbyclient')

    async def _start(self):
        if self._browser:
            return
        args = await asyncio.to_thread(_sandbox_args)
        self._driver = await async_playwright().start()
        try:
            self._browser = await self._driver.chromium.launch(
                executable_path='/usr/bin/bwrap', ignore_default_args=True, args=args, timeout=12000,
                env={'PATH':'/usr/bin', 'LANG':'C.UTF-8'})
            self._context = await self._browser.new_context(
                service_workers='block', accept_downloads=False, permissions=[],
                viewport={'width':1100, 'height':740}, device_scale_factor=1)
            self._context.set_default_timeout(3500)
            await self._context.route('**/*', self._route)
            self._page = await self._context.new_page()
            self._page.on('popup', lambda popup: popup.close())
        except BaseException:
            await self.close()
            raise

    def _check_url(self):
        if not self._page or self._page.is_closed() or self._page.url != self._url:
            raise ValueError('The rendered document changed. Approve opening the report again.')

    async def open(self, url: str, html: str):
        parsed = urlsplit(url)
        if (parsed.scheme not in ('http', 'https') or not parsed.hostname or parsed.username is not None
                or parsed.fragment or len(html.encode()) > 512 * 1024):
            raise ValueError('Expected a bounded HTTP(S) report document without credentials or fragments.')
        await self._start()
        await self._invalidate()
        self._url = ''
        self._allow_load = (url, html)
        try:
            response = await self._page.goto(url, wait_until='domcontentloaded', timeout=7000)
            if self._allow_load is not None or not response or response.status != 200 or self._page.url != url:
                raise ValueError('The browser did not load the exact approved report.')
            self._url = url
            return await self.observe()
        finally:
            self._allow_load = None

    async def _invalidate(self):
        handles, self._controls = self._controls, {}
        for handle, _ in handles.values():
            await handle.dispose()

    async def observe(self):
        self._check_url()
        await self._invalidate()
        page = self._page
        result = await page.evaluate(_DOM)
        result.update(url=self._url, aria=(await page.locator('body').aria_snapshot())[:16000], controls=[])
        candidates = page.locator(_SELECTABLE)
        for i in range(min(64, await candidates.count())):
            node = await candidates.nth(i).element_handle(timeout=1200)
            description = await node.evaluate(_DESCRIBE) if await node.is_visible() else None
            if description:
                control = secrets.token_hex(5)
                self._controls[control] = node, description
                result['controls'].append({**description, 'id':control})
            else:
                await node.dispose()
        self._check_url()
        return result

    async def act(self, tool: str, control: str = '', value: str = ''):
        self._check_url()
        if tool in ('click', 'fill'):
            if control not in self._controls:
                raise ValueError('Control expired. Observe the report and review the new action.')
            node, described = self._controls[control]
            if not await node.is_visible() or await node.evaluate(_DESCRIBE) != described:
                raise ValueError('The observed control changed. Observe again.')
            kind = described['kind']
            if tool == 'fill' and kind == 'textbox' and isinstance(value, str) and len(value) <= 200:
                await node.fill(value)
            elif tool == 'click' and kind in ('button', 'link'):
                if kind == 'link' and described['href'] != self._url:
                    raise ValueError('Approve opening the exact linked URL as a separate document.')
                await node.click()
            else:
                raise ValueError('Action is incompatible with this observed control.')
        elif tool == 'scroll' and value in ('up', 'down'):
            await self._page.evaluate('(direction)=>window.scrollBy(0,direction * innerHeight * .8)',
                                      1 if value == 'down' else -1)
        elif tool == 'wait' and isinstance(value, str) and 0 < len(value) <= 160:
            await self._page.wait_for_function('text => document.body.innerText.includes(text)', arg=value, timeout=3000)
        else:
            raise ValueError('Unknown report action or invalid bounded action argument.')
        return await self.observe()

    async def screenshot(self):
        self._check_url()
        png = await self._page.screenshot(type='png', timeout=3500)
        self._check_url()
        return png

    async def close(self):
        self._controls.clear()
        self._allow_load = None
        self._url = ''
        try:
            if self._browser:
                await self._browser.close()
        finally:
            if self._driver:
                await self._driver.stop()
            self._driver = self._browser = self._context = self._page = None
