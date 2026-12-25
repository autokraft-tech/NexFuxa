'use strict';

const path = require('node:path');
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');

// Use the same optional ADS driver as the plugin manager, in the disposable userDir only.
const [, , mode, work] = process.argv;
const packages = process.env.FUXA_TEST_ADS_PACKAGES;
if (packages) {
    const version = require(path.resolve(packages, 'node_modules/ads-client/package.json')).version;
    if (version !== '2.1.0') throw new Error('Expected ads-client@2.1.0');
    fs.cpSync(path.resolve(packages, 'node_modules'), path.resolve(work, '../_pkg/runtime/node_modules'),
        { recursive: true });
} else {
    require.resolve('ads-client', { paths: [path.resolve(__dirname, '../../server')] });
}
execFileSync(process.execPath, [path.join(__dirname, 'widget-prefix-fixture.cjs'), mode, work], { stdio: 'inherit' });
