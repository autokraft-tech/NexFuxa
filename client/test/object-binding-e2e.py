"""Run with python client/test/object-binding-e2e.py <Engineering UI devices.json> [image].

Requires Docker Compose, Playwright Python with Chromium, and the Engineering
browser test's V101/V102 export. Only a disposable, network-isolated server
receives the package. The proxy exposes HTTP/WebSocket on loopback only.
"""
import json
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import time
import uuid
from urllib.request import urlopen

from playwright.sync_api import expect, sync_playwright


def wait_ready(url):
    for _ in range(90):
        try:
            with urlopen(url + '/api/project', timeout=2) as response:
                if 'hmi' in json.load(response):
                    return
        except (OSError, ValueError):
            pass
        time.sleep(1)
    raise TimeoutError(url)


def exercise(page, url, package, output, restart):
    devices = json.loads(package.read_text(encoding='utf-8'))
    device, = [d for d in devices if d.get('nexfuxa', {}).get('instances')]
    instances = {i['prefix']: i for i in device['nexfuxa']['instances']}
    assert set(instances) == {'V101', 'V102'}
    sockets, writes, errors, previews = [], [], [], []

    def connect(socket):
        server = socket.connect_to_server()
        sockets.append(socket)

        def outgoing(frame):
            if 'device-values' in str(frame) and '"set"' in str(frame):
                writes.append(frame)
            server.send(frame)

        socket.on_message(outgoing)

    def confirm(dialog):
        if dialog.type == 'confirm' and dialog.message.startswith('Import'):
            previews.append(dialog.message)
            dialog.accept()
        else:
            print('Unexpected dialog', dialog.message, flush=True)
            errors.append(dialog.message)
            dialog.dismiss()

    page.on('dialog', confirm)
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.route_web_socket('**/socket.io/**', connect)

    def project():
        return page.request.get(url + '/api/project').json()

    def open_page(path):
        page.goto(url + path, wait_until='networkidle')
        for selector in ['app-section-message-dialog', 'app-onboarding-wizard']:
            close = page.locator(selector).get_by_role('button', name='CLOSE', exact=True)
            if close.count():
                close.first.click()

    for index in range(2):
        open_page('/device')
        with page.expect_response(lambda r: r.url.endswith('/api/projectData') and
                                  r.request.post_data_json.get('cmd') == 'import-objects') as imported:
            page.locator('#devicesConfigFileUpload').set_input_files(package)
        assert imported.value.ok, imported.value.text()
        assert len(previews) == index + 1
        saved = project()['devices'][device['id']]
        assert saved['nexfuxa'] == device['nexfuxa']
        assert saved['tags'].keys() == device['tags'].keys()
        if index:
            assert saved == initial
        else:
            initial = saved

    print('Imported twice with stable tag IDs and object metadata', flush=True)
    open_page('/editor')
    page.get_by_text('MainView', exact=True).first.click()
    widget = page.get_by_role('button', name='Valve Symbol', exact=True)
    if page.locator('mat-expansion-panel-header').filter(has_text='Widgets').get_attribute('aria-expanded') == 'false':
        page.get_by_text('Widgets', exact=True).first.click()
    with page.expect_response(re.compile(r'NexFuxa_ValveSymbol\.svg')) as asset:
        widget.click()
    assert asset.value.ok
    page.locator('#svgroot').click(position=dict(x=1249, y=978))
    symbols = page.locator('#svgroot metadata[data-nexfuxa-valve-symbol]')
    panel = page.locator('flex-widget-property')
    field = panel.get_by_label('Prefix', exact=True)

    for index, prefix in enumerate(['V101', 'V102']):
        if index:
            page.keyboard.press('Control+c')
            canvas = page.locator('#svgroot').bounding_box()
            page.mouse.move(canvas['x'] + 1535, canvas['y'] + 1080)
            page.keyboard.press('Control+v')
        expect(symbols).to_have_count(index + 1)
        page.locator('gauge-base button').click()
        expect(panel).not_to_contain_text(re.compile('Binding Mode|PLC Device|Variables Mapping|Inherit Faceplate'))
        if index:
            expect(field).to_have_value('V101')
            field.fill('V404')
            expect(panel.get_by_role('status')).to_contain_text('Object not found')
            field.fill('V10')
            page.get_by_role('option', name=re.compile('V102')).click()
        else:
            field.fill(prefix)
            field.press('Tab')
        expect(field).to_have_value(prefix)
        if index:
            page.screenshot(path=output / 'editor.png')
        page.get_by_role('button', name='OK', exact=True).click()
        expect(panel).to_have_count(0)

    for action, expected in [('undo', 'V101'), ('redo', 'V102')]:
        page.locator('#tool_' + action).click()
        symbols.last.locator('..').click(force=True)
        page.locator('gauge-base button').click()
        expect(field).to_have_value(expected)
        page.get_by_role('button', name=re.compile('cancel', re.I)).click()
        expect(panel).to_have_count(0)
    print('Undo and redo restored the correct references', flush=True)
    page.locator('app-header button[title="Save Project"]').click()
    with page.expect_response(lambda r: r.url.endswith('/api/projectData') and
                              r.request.post_data_json.get('cmd') == 'set-view') as save:
        page.get_by_role('menuitem', name='Save Project', exact=True).click()
    assert save.value.ok
    saved = project()
    view = next(v for v in saved['hmi']['views'] if v['name'] == 'MainView')
    refs = [i['property']['objectBinding'] for i in view['items'].values() if i.get('property', {}).get('objectBinding')]
    assert sorted(r['instanceId'] for r in refs) == sorted(i['instanceId'] for i in instances.values()), refs
    (output / 'project.json').write_text(json.dumps(saved, ensure_ascii=False, indent=2), encoding='utf8')

    print('Saved two distinct object references', flush=True)

    def feedback():
        # Inject simulated incoming Socket.IO events only. Never send PLC commands.
        values = []
        for prefix, instance in instances.items():
            active = 'Sts.Extended' if prefix == 'V101' else 'Sts.Retracted'
            for name, member in instance['members'].items():
                if name.startswith('Sts.') and member['dataType'] == 'BOOL':
                    values.append(dict(id=member['tagId'], value=name == active))
        for event, data in [('device-status', dict(status='connect-ok')), ('device-values', dict(values=values))]:
            sockets[-1].send('42' + json.dumps([event, dict(id=device['id'], **data)]))

    for cycle in range(2):
        if cycle:
            page.goto('about:blank')
            response = page.request.post(url + '/api/project', data=saved)
            assert response.ok, response.text()
            print('Independent windows passed, project reimported, restarting Runtime', flush=True)
            restart()
            wait_ready(url)
            assert project()['devices'][device['id']]['nexfuxa'] == device['nexfuxa']
        open_page('/home?viewName=MainView')
        host = page.locator('app-home app-fuxa-view').first
        expect(host.locator('metadata[data-nexfuxa-valve-symbol]')).to_have_count(2)
        feedback()
        dialogs = page.locator('dialog[data-prefix]')
        first = page.locator('dialog[data-prefix="V101"]')
        second = page.locator('dialog[data-prefix="V102"]')
        for prefix, status in [('V101', 'EXTENDED'), ('V102', 'RETRACTED')]:
            symbol = host.locator(f'svg[aria-label^="{prefix}"]')
            expect(symbol.locator('[data-part="status"]')).to_have_text(status)
            symbol.click()
            feedback()
            expect(page.locator(f'dialog[data-prefix="{prefix}"]')).to_contain_text(status)
        expect(dialogs).to_have_count(2)
        if not cycle:
            page.screenshot(path=output / 'faceplates.png')
        first.get_by_role('button', name='Diagnostics').click()
        expect(first).to_contain_text(instances['V101']['instanceId'])
        expect(second).to_contain_text('RETRACTED')
        host.locator('svg[aria-label^="V101"]').press('Enter')
        expect(dialogs).to_have_count(2)
        expect(first).to_contain_text(instances['V101']['instanceId'])
        for _ in range(3):
            first.get_by_role('button', name='Close', exact=True).click()
            expect(dialogs).to_have_count(1)
            expect(second).to_contain_text('RETRACTED')
            host.locator('svg[aria-label^="V101"]').click()
            feedback()
            expect(first).to_contain_text('EXTENDED')
        assert not writes and not errors, (writes, errors)

    # Simulate a deleted object in the next project read, keeping the V101
    # symbol and replaying its old feedback to prove that resolution fails closed.
    def remove_instance(route):
        response = route.fetch()
        data = response.json()
        data['devices'][device['id']]['nexfuxa']['instances'] = [instances['V102']]
        route.fulfill(response=response, json=data)

    page.route(re.compile(r'/api/project(?:\?|$)'), remove_instance)
    page.reload(wait_until='networkidle')
    expect(dialogs).to_have_count(0)
    expect(host.locator('metadata[data-nexfuxa-valve-symbol]')).to_have_count(2)
    feedback()
    expect(host.locator('[data-part="status"]').filter(has_text='RETRACTED')).to_have_count(1)
    expect(host.locator('[data-part="status"]').filter(has_text='EXTENDED')).to_have_count(0)
    host.locator('svg[role="button"]').filter(has=page.locator('metadata[data-nexfuxa-valve-symbol]')).first.click()
    unbound = page.locator('dialog[data-prefix=""]')
    expect(unbound).to_contain_text('Unbound')
    expect(unbound).to_contain_text('Object not found')
    expect(unbound.get_by_role('button')).to_have_count(1)
    assert not writes and not errors, (writes, errors)
    print('Restart, missing object and zero writes passed', flush=True)


def main():
    package = Path(sys.argv[1]).resolve(strict=True)
    image = sys.argv[2] if len(sys.argv) > 2 else 'nexfuxa:object-v2'
    output = Path(__file__).resolve().parents[2] / '_reports' / 'object'
    output.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp:
        config = Path(tmp) / 'compose.json'
        config.write_text(json.dumps(dict(
            services=dict(
                runtime=dict(image=image, networks=['private']),
                proxy=dict(image=image, networks=['private', 'default'], ports=['127.0.0.1::1881'],
                           command=['node', '-e', """
                               const net = require('node:net');
                               net.createServer(c => {
                                   const s = net.connect(1881, 'runtime');
                                   c.on('error', () => s.destroy());
                                   s.on('error', () => c.destroy());
                                   c.pipe(s).pipe(c);
                               }).listen(1881);
                           """])),
            networks=dict(private=dict(internal=True), default={}))))
        command = ['docker', 'compose', '-p', 'objects-' + uuid.uuid4().hex, '-f', str(config)]
        try:
            subprocess.run(command + ['up', '-d'], check=True)
            url = 'http://' + subprocess.check_output(command + ['port', 'proxy', '1881'], text=True).strip()
            wait_ready(url)
            with sync_playwright() as pw:
                browser = pw.chromium.launch()
                page = browser.new_page(locale='en-US', viewport=dict(width=1700, height=920))
                page.set_default_timeout(8500)
                try:
                    exercise(page, url, package, output, lambda: subprocess.run(command + ['restart', 'runtime'], check=True))
                except Exception:
                    print(page.locator('body').inner_text()[-800:], flush=True)
                    page.screenshot(path=output / 'failure.png')
                    raise
                finally:
                    browser.close()
        finally:
            (output / 'compose.log').write_bytes(subprocess.check_output(command + ['logs']))
            subprocess.run(command + ['down', '-v'], check=True)


if __name__ == '__main__':
    main()
