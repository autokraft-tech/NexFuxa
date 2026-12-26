"""Validate an offline release and derive the matching Windows online ZIP."""
import argparse
import hashlib
from pathlib import Path
import re
import zipfile


def package(offline, image, digest=None):
    if not re.fullmatch(r'[a-z0-9][a-z0-9._-]*/[a-z0-9][a-z0-9._-]*:[0-9]+\.[0-9]+\.[0-9]+', image):
        raise ValueError('Expected namespace/repository:X.Y.Z')
    if digest and not re.fullmatch(r'sha256:[a-f0-9]{64}', digest):
        raise ValueError('Invalid registry digest')
    online = offline.with_name(offline.stem.removesuffix('-offline') + '-online.zip')
    required = {'EventLoggerBridge.exe', 'Start.cmd', 'Stop.cmd', 'Bridge.ps1',
                'Backup.cmd', 'Restore.cmd', 'Update.cmd', 'Rollback.cmd', 'Version.cmd',
                'Maintenance.ps1', 'README.md', 'version.txt', 'bridge-provider.cmd',
                'targets.txt', 'compose.yaml', 'licenses/FUXA.txt',
                'licenses/License.md', 'runtime.tar', 'image.id'}
    with zipfile.ZipFile(offline) as source:
        names = set(source.namelist())
        unexpected = {n for n in names - required if not re.fullmatch(
            r'licenses/(Legal/)?[a-zA-Z0-9_.-]+\.(txt|TXT)|licenses/(Legal/)?', n)}
        if unexpected or required - names or len(names) != len(source.infolist()):
            raise ValueError(f'Unexpected or missing release files: {unexpected}, {required - names}')
        if source.read('version.txt').decode('ascii').strip() != image.split(':')[1]:
            raise ValueError('Package version does not match runtime image')
        if source.read('targets.txt').strip() or source.testzip():
            raise ValueError('Public bundles require an empty target list and valid ZIP entries')
        with source.open('EventLoggerBridge.exe') as exe:
            header = exe.read(2)
        if source.getinfo('runtime.tar').file_size == 0 or header != b'MZ':
            raise ValueError('Invalid runtime or Windows executable')
        compose = source.read('compose.yaml').decode()
        if compose.count('image: ' + image) != 1 or compose.count('pull_policy: never') != 1:
            raise ValueError('Unexpected deployment template or image version')
        ref = image.split(':')[0] + '@' + digest if digest else image
        # Previews must never pull an unowned placeholder repository.
        if digest:
            compose = compose.replace('image: ' + image, 'image: ' + ref).replace('pull_policy: never', 'pull_policy: missing')
        with zipfile.ZipFile(online, 'w', zipfile.ZIP_DEFLATED, compresslevel=1) as dest:
            for name in sorted(names - {'runtime.tar', 'image.id'}):
                dest.writestr(name, compose.encode() if name == 'compose.yaml' else source.read(name))
    with (offline.parent / 'SHA256SUMS').open('w', encoding='ascii', newline='\n') as sums:
        for path in (offline, online):
            with path.open('rb') as data:
                sums.write(f'{hashlib.file_digest(data, "sha256").hexdigest()}  {path.name}\n')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('offline', type=Path)
    parser.add_argument('image')
    parser.add_argument('--digest')
    args = parser.parse_args()
    package(args.offline, args.image, args.digest)
