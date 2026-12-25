"""Native alarm UI, HTTP, Socket.IO and real runtime using only disposable storage."""
import importlib.util
import json
import os
import re
import secrets
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

spec = importlib.util.spec_from_file_location('fixture_runner', Path(__file__).with_name('widget-prefix-e2e.py'))
runner = importlib.util.module_from_spec(spec)
spec.loader.exec_module(runner)
text = '泵温 86°C %d'


def exercise(url, server, restarted=False):
    def emit(action):
        server.stdin.write(json.dumps(dict(event='fixture:alarm', payload=action)) + '\n')
        server.stdin.flush()

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        page = browser.new_page(viewport=dict(width=1440, height=900), locale='en-US')
        page.set_default_timeout(10000)
        errors = []

        def login(tab, username):
            profile = tab.request.post(url + '/api/signin', data={
                'username': username, 'password': os.environ['ALARM_TEST_PASSWORD']
            }).json()['data']
            profile['infoRoles'] = json.loads(profile['info'])['roles']
            tab.add_init_script("sessionStorage.setItem('currentUser', " + json.dumps(json.dumps(profile)) + ")")
            return {'x-access-token': profile['token']}

        operator = login(page, 'operator')
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.on('console', lambda msg: errors.append(msg.text) if msg.type == 'error' else None)
        page.on('response', lambda res: errors.append(f'{res.status} {res.url}') if res.status >= 400 else None)

        def evidence(name):
            if os.getenv('ALARM_EVIDENCE'):
                page.screenshot(path=str(Path(os.environ['ALARM_EVIDENCE']) / f'alarm-{name}.png'), animations='disabled')

        def current(**filters):
            response = page.request.get(url + '/api/alarms', headers=operator, params={'filter': json.dumps(filters)})
            assert response.ok, response.status
            return response.json()

        try:
            page.goto(url + '/home/Alarm%20test')
            button = page.locator('.alarm-button button').first
            expect(button).to_be_visible()
            button.click()
            panel = page.locator('#alarms-panel')
            expect(panel).to_be_visible()
            counter = button.locator('.button-counter')
            row = panel.locator('mat-row').filter(has_text=text)
            if not restarted:
                expect(counter).to_have_text('0')
                expect(row).to_have_count(0)
                emit('raise')
                expect(counter).to_have_text('1', timeout=8000)
                expect(row).to_be_visible(timeout=8000)
                expect(row.locator('.mat-column-group')).to_have_text('Line A')
                evidence('raised')
                emit('native')
                expect(counter).to_have_text('2', timeout=9000)
                expect(panel.get_by_text('Native temperature', exact=True)).to_be_visible(timeout=8000)
                assert [a['text'] for a in current(group='Line A', priority=['high'])] == [text]
                assert [a['text'] for a in current(priority=['highhigh'])] == ['Native temperature']
                assert not current(group='Line B', priority=['high'])
                viewer = browser.new_page(locale='en-US')
                read_only = login(viewer, 'viewer')
                viewer.goto(url + '/home/Alarm%20test')
                expect(viewer.locator('.alarm-button .button-counter').first).to_have_text('1')
                viewer.locator('.alarm-button button').first.click()
                expect(viewer.locator('#alarms-panel mat-row')).to_have_count(1)
                expect(viewer.locator('mat-row .mat-column-ack button')).to_be_disabled()
                visible = viewer.request.get(url + '/api/alarms', headers=read_only).json()
                assert len(visible) == 1 and visible[0]['toack'] == 0
                denied = viewer.request.post(url + '/api/alarmack', headers=read_only,
                                             data={'params': visible[0]['name']})
                assert denied.status == 401, denied.status
                hidden = login(browser.new_page(), 'other')
                for endpoint in ('alarms', 'alarmsHistory'):
                    assert page.request.get(url + '/api/' + endpoint, headers=hidden).json() == []
                with page.expect_response('**/api/alarmack') as response:
                    row.locator('.mat-column-ack button').click()
                assert response.value.ok
                expect(row.locator('.mat-column-status')).to_have_text('Active-ACK')
                expect(row.locator('.mat-column-ack button')).to_be_disabled()
                evidence('acknowledged')
                emit('clear')
                expect(row).to_have_count(0)
                expect(counter).to_have_text('1')
                expect(viewer.locator('.alarm-button .button-counter').first).to_have_text('0')
                emit('repeat')
                expect(counter).to_have_text('2')
                expect(panel.get_by_text('Repeat', exact=True)).to_be_visible()
                panel.locator('mat-header-cell.mat-column-ack button').click()
                with page.expect_response('**/api/alarmack') as response:
                    page.locator('mat-dialog-container').get_by_role('button', name='OK').click()
                assert response.value.ok
                expect(panel.get_by_text('Active-ACK', exact=True)).to_have_count(2, timeout=8000)
                assert all(item['acktime'] for item in current())
                evidence('bulk')
            panel.locator('button.header-tools-options').filter(has_text='more_vert').click()
            page.get_by_text('History Alarms', exact=True).click()
            with page.expect_response('**/api/alarmsHistory*') as response:
                page.get_by_role('button', name='APPLY').click()
            assert response.value.ok
            rows = [item for item in response.value.json() if item['text'] == text]
            assert len(rows) == 1 and 0 < rows[0]['ontime'] <= rows[0]['acktime'] <= rows[0]['offtime'], rows
            assert rows[0]['userack'] == 'operator', rows
            expect(row).to_have_count(1)
            for column in ('ontime', 'offtime', 'acktime'):
                expect(row.locator('.mat-column-' + column)).to_have_text(re.compile(r'\d{4}\.\d{2}\.\d{2}'))
            evidence('restarted' if restarted else 'history')
            assert not errors, errors
            print('Native alarm browser assertions passed, restarted =', restarted)
        except Exception:
            evidence('failure')
            print(errors, current() if server.poll() is None else 'server exited')
            raise
        finally:
            browser.close()


if __name__ == '__main__':
    os.environ['ALARM_TEST_PASSWORD'] = secrets.token_urlsafe(24)
    runner.main(fixture='alarm-provider-fixture.cjs', runner=exercise,
                restart_runner=lambda url, server: exercise(url, server, True))
