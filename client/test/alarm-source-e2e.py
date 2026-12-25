"""Edit a disabled ADS device through the production UI. Never opens an ADS connection."""
import importlib.util
import os
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

spec = importlib.util.spec_from_file_location('fixture_runner', Path(__file__).with_name('widget-prefix-e2e.py'))
runner = importlib.util.module_from_spec(spec)
spec.loader.exec_module(runner)


def run_browser(url, server):
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        page = browser.new_page(viewport=dict(width=1366, height=850), locale='en-US')
        page.set_default_timeout(8000)
        page.add_locator_handler(page.get_by_text('Connection Drivers via Plugins', exact=True),
                                 lambda: page.get_by_role('button', name='CLOSE', exact=True).click())
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.on('console', lambda message: errors.append(message.text) if message.type == 'error' else None)
        page.on('response', lambda response: errors.append(f'{response.status} {response.url}')
                if response.status >= 400 else None)

        def screenshot(name):
            if os.getenv('ALARM_EVIDENCE'):
                page.screenshot(path=str(Path(os.environ['ALARM_EVIDENCE']) / f'{name}.png'), animations='disabled')

        def open_device():
            page.goto(url + '/device')
            page.get_by_text('TwinCAT_ADS Fixture', exact=True).first.locator('..').locator('button.device-edit').click()

        try:
            open_device()
            toggle = page.locator('nex-alarm-source [role=switch]')
            expect(toggle).not_to_be_checked()
            toggle.click()
            settings = page.locator('nex-alarm-source button[mat-button]')
            expect(settings).to_be_visible()
            screenshot('ads-device')
            settings.click()
            modal = page.locator('mat-dialog-container').last
            expect(modal.locator('h2')).to_have_text('TwinCAT EventLogger')
            group = modal.locator('input:not([type])').first
            group.fill('包装线 °C')
            confirm = modal.locator('[mat-dialog-actions] button').last
            guid = modal.locator('input:not([type])').last
            guid.fill('invalid')
            expect(confirm).to_be_disabled()
            guid.fill('')
            expect(confirm).to_be_enabled()
            screenshot('ads-options')
            page.set_viewport_size(dict(width=390, height=844))
            expect(confirm).to_be_in_viewport()
            screenshot('ads-mobile')
            page.set_viewport_size(dict(width=1366, height=850))
            confirm.click()
            expect(page.locator('mat-dialog-container')).to_have_count(1)
            page.locator('.dialog-action button').last.click()
            expect(page.locator('mat-dialog-container')).to_have_count(0)
            for _ in range(40):
                device = page.request.get(url + '/api/project').json()['devices'][runner.DEVICE]
                config = (device['property'].get('options') or {}).get('alarmProvider')
                if config:
                    break
                page.wait_for_timeout(100)
            assert config and config['group'] == '包装线 °C', config
            assert config['enabled'] and config['history'] and not config['confirmation']
            assert device['enabled'] is False
            open_device()
            expect(toggle).to_be_checked()
            settings.click()
            expect(group).to_have_value('包装线 °C')
            assert not errors, errors
        except Exception:
            screenshot('ads-failure')
            print(errors)
            raise
        finally:
            browser.close()


if __name__ == '__main__':
    runner.main(fixture='alarm-source-fixture.cjs', runner=run_browser)
