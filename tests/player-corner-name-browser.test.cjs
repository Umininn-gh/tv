'use strict';

const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const { createRequire } = require('node:module');

// Reuse the production media/layout/motion fixture, without registering its
// feature cases. The actual app, CSS and userscript remain unmodified.
const harnessFile = path.join(__dirname, 'player-heart-promote-browser.test.cjs');
const harnessRequire = createRequire(harnessFile), harnessModule = { exports: {} };
const harnessTest = Object.assign(() => {}, { before: test.before, after: test.after });
vm.runInThisContext('(function(require,module,exports,__dirname,__filename){\n' + fs.readFileSync(harnessFile, 'utf8') + '\n' +
    'module.exports={setup,settled,fixed,geometry,heart,actualMouseWindowAction,snapshot,assertContinuity,assertAudioContinuity};\n})',
    { filename: harnessFile })(name => name === 'node:test' ? harnessTest : harnessRequire(name),
    harnessModule, harnessModule.exports, __dirname, harnessFile);
const { setup, settled, fixed, geometry, heart, actualMouseWindowAction, snapshot, assertContinuity, assertAudioContinuity } = harnessModule.exports;
const browserCase = { skip: process.env.UMININN_BROWSER_TESTS !== '1', timeout: 60000 };
const cell = (f, key) => f.page.locator(`.player-window-cell[data-player-key=${JSON.stringify(key)}]`);
const label = (f, key) => cell(f, key).locator('.player-window-name');
const activeNames = f => f.page.evaluate(() => Object.fromEntries([...activePlayers].map(([key, entry]) => [key, entry.channel.name])));
async function capture(f, key, name) {
    if (process.env.UMININN_CORNER_NAME_SCREENSHOTS !== '1') return;
    const folder = path.join(__dirname, '../outputs'); fs.mkdirSync(folder, { recursive: true });
    await cell(f, key).screenshot({ path: path.join(folder, `player-corner-name-${name}.png`) });
}

async function visibleNames(f) {
    return f.page.locator('.player-window-name').evaluateAll(nodes => nodes.filter(node => !node.hidden &&
        getComputedStyle(node).display !== 'none' && node.getClientRects().length > 0)
        .map(node => node.closest('.player-window-cell').dataset.playerKey).sort());
}
async function nameState(f, key, action) {
    return cell(f, key).evaluate((node, action) => {
        const name = node.querySelector('.player-window-name'), button = node.querySelector(`[data-player-action="${action}"]`);
        const rect = element => { const value = element.getBoundingClientRect();
            return { left: value.left, right: value.right, top: value.top, bottom: value.bottom, width: value.width, height: value.height }; };
        const style = getComputedStyle(name), bounds = name.getBoundingClientRect();
        const hit = bounds.width > 0 ? document.elementFromPoint(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2) : null;
        // Compare painted controls in the same coordinate space, including
        // variable numbers of direction arrows along an enlarged tile.
        const controls = [...node.children].filter(element => {
            const style = getComputedStyle(element);
            return element.matches('button,.player-window-buttons') && element.getClientRects().length &&
                style.visibility === 'visible' && Number(style.opacity) > 0;
        }).map(element => ({ action: element.dataset.playerAction || 'toolbar', ...rect(element) }));
        return { text: name.textContent, title: button.title, hidden: name.hidden, name: rect(name), controls, tile: rect(node),
            keyboard: button.matches(':focus-visible'), hovered: node.dataset.hovered === 'true',
            pointerEvents: style.pointerEvents, opacity: Number(style.opacity), overflow: style.overflow,
            textOverflow: style.textOverflow, whiteSpace: style.whiteSpace, scrollWidth: name.scrollWidth,
            hitName: Boolean(hit?.closest('.player-window-name')) };
    }, action);
}

function assertTopCenter(state, { compact = false, allowHidden = false } = {}) {
    const { name, tile, controls } = state;
    assert.equal(state.pointerEvents, 'none'); assert.equal(state.hitName, false);
    if (allowHidden && !name.width && !name.height) return;
    assert.ok(!state.hidden && name.width > 0 && name.height > 0 && state.opacity > 0, JSON.stringify(state));
    assert.ok(Math.abs((name.left + name.right - tile.left - tile.right) / 2) < .55, 'centered within the whole tile, including asymmetric controls');
    assert.ok(name.left >= tile.left && name.right <= tile.right && name.top >= tile.top && name.bottom <= tile.bottom);
    const offset = name.top - tile.top;
    if (compact && offset > 3.5) {
        const toolbar = controls.find(control => control.action === 'toolbar');
        assert.ok(toolbar && name.top >= toolbar.bottom && name.top <= toolbar.bottom + 4, JSON.stringify(state));
    } else assert.ok(Math.abs(offset - 3) < .55, 'aligned with top shortcuts');
    for (const control of controls) {
        assert.ok(name.right <= control.left + .05 || name.left >= control.right - .05 ||
            name.bottom <= control.top + .05 || name.top >= control.bottom - .05,
            'a visible name must clear ' + control.action + ': ' + JSON.stringify(state));
    }
}

// Opacity is significant: the hover labels and controls can keep their
// rectangles while transparent, so isVisible() alone cannot test this setting.
async function assertIdleNames(f, expected) {
    await f.page.mouse.move(1990, 1290);
    await settled(f);
    const evidence = await f.page.locator('.player-window-cell').evaluateAll(cells => {
        function painted(element) {
            const style = getComputedStyle(element), rect = element.getBoundingClientRect();
            return rect.width > 0 && rect.height > 0 && style.visibility === 'visible' && Number(style.opacity) > 0;
        }
        return cells.map(cell => {
            const tile = cell.getBoundingClientRect();
            const names = [...cell.querySelectorAll('.player-window-name')].filter(painted).map(label => {
                const rect = label.getBoundingClientRect();
                return { text: label.textContent, children: label.childElementCount, pointer: getComputedStyle(label).pointerEvents,
                    centered: Math.abs((rect.left + rect.right - tile.left - tile.right) / 2) < .55,
                    y: rect.top - tile.top, fits: rect.left >= tile.left && rect.right <= tile.right && rect.bottom <= tile.bottom };
            });
            const controls = [...cell.children].filter(node => node.matches('.player-window-buttons,button') && painted(node));
            return { key: cell.dataset.playerKey, names, controls: controls.map(node => node.className) };
        });
    });
    assert.ok(evidence.length > 0);
    for (const { key, names, controls } of evidence) {
        assert.deepEqual(controls, [], key + ' never pins a control with the name');
        assert.deepEqual(names, expected[key] ? [{ text: expected[key], children: 0, pointer: 'none', centered: true, y: 3, fits: true }] : [], key);
    }
    assert.deepEqual(evidence.filter(item => item.names.length).map(item => item.key).sort(), Object.keys(expected).sort());
}

test('the persistent preference affects only idle names on native and embedded players, without reloading media', browserCase, async t => {
    for (const [platform, options] of [['direct iframe', { audioUserscript: true }], ['scaled Kick', { productionKick: true }],
        ['nested Twitch and fallback', { productionTwitch: true }]]) await t.test(platform, async st => {
        const f = await setup(st, options); if (!f) return;
        const { keys, initial } = await fixed(f), before = await snapshot(f);
        const names = await activeNames(f);
        await assertIdleNames(f, names);
        if (options.audioUserscript) await capture(f, keys[0], 'idle');
        for (const enabled of [false, true]) {
            await f.page.evaluate(value => { document.documentElement.dataset.playerNames = String(value); }, enabled);
            await assertIdleNames(f, enabled ? names : {});
            const tile = await cell(f, keys[0]).boundingBox();
            await f.page.mouse.move(tile.x + tile.width / 2, tile.y + tile.height / 2);
            await f.page.waitForFunction(() => document.querySelector('.player-window-cell[data-hovered="true"]'));
            await settled(f);
            const state = await nameState(f, keys[0], 'promote-top-right');
            assert.equal(await label(f, keys[0]).count(), 1, 'hover reuses the same label');
            assert.equal(state.text, names[keys[0]]); assert.equal(state.hovered, true);
            assertTopCenter(state);
            await assertIdleNames(f, enabled ? names : {});
        }
        assert.deepEqual(await geometry(f), initial);
        await assertContinuity(f, before);
    });
});

test('the actual toolbar checkbox switches channel selection between top and center names without losing highlights', browserCase, async t => {
    const f = await setup(t); if (!f) return;
    const read = (migrated, legacy) => {
        const source = path.join(__dirname, '../site', migrated);
        return fs.readFileSync(fs.existsSync(source) ? source : path.join(__dirname, '..', legacy), 'utf8');
    };
    const html = read('index.html', 'index.html');
    const start = html.indexOf('<div id="top-bar">'), end = html.indexOf('<div id="admin-modal"', start);
    assert.ok(start >= 0 && end > start);
    // Replace the fixture's stub toolbar before taking the media snapshot.
    await f.page.evaluate(markup => {
        const stub = document.getElementById('more-channels-btn').parentElement;
        stub.insertAdjacentHTML('beforebegin', markup);
        stub.remove();
    }, html.slice(start, end));
    await f.page.addScriptTag({ content: read('assets/js/topbar-menu.js', 'topbar-menu.js') });
    await f.page.evaluate(() => { window.topbarOptionsMenu = UmininnTopbarMenu.create({ window, document }); topbarOptionsMenu.start(); });
    const { keys, initial } = await fixed(f), before = await snapshot(f), names = await activeNames(f);
    const button = f.page.locator('#topbar-av-btn'), checkbox = f.page.locator('#show-player-names');
    const watch = f.page.locator('#more-channels-btn'), overlay = f.page.locator('#player-name-overlay');
    assert.equal(await checkbox.isChecked(), true);
    assert.equal(await checkbox.evaluate(node => node.labels[0].textContent.trim()), '常駐台名');
    await assertIdleNames(f, names);
    async function checkCenter(visible) {
        const labels = await overlay.locator('.player-name-cell').evaluateAll(cells => cells.map(cell => {
            const label = cell.querySelector('.player-name-label'), rect = label.getBoundingClientRect(), style = getComputedStyle(label);
            return { key: cell.dataset.playerKey, name: label.textContent,
                painted: rect.width > 0 && rect.height > 0 && style.visibility === 'visible' && Number(style.opacity) > 0 };
        }));
        assert.deepEqual(Object.fromEntries(labels.map(item => [item.key, item.name])), names);
        assert.deepEqual(labels.filter(item => item.painted).map(item => item.key).sort(), visible ? [...keys].sort() : []);
    }
    for (const enabled of [true, false, true]) {
        await button.click();
        await checkbox.setChecked(enabled);
        await f.page.keyboard.press('Escape');
        await watch.click(); await overlay.waitFor({ state: 'visible' });
        await assertIdleNames(f, enabled ? names : {});
        await checkCenter(!enabled);
        if (enabled) {
            await f.page.evaluate(() => document.documentElement.removeAttribute('data-player-names'));
            await checkCenter(false);
            await f.page.evaluate(() => { document.documentElement.dataset.playerNames = 'true'; });
        }
        await f.page.locator('#channel-options .channel-option-cell').filter({ hasText: names[keys[2]] }).hover();
        const highlighted = overlay.locator('.player-name-cell[data-player-highlighted]');
        await highlighted.waitFor({ state: 'visible' });
        assert.equal(await highlighted.getAttribute('data-player-key'), keys[2]);
        assert.notEqual(await highlighted.evaluate(node => getComputedStyle(node).boxShadow), 'none');
        // The playback controller owns a separate visibility flag. It takes
        // precedence while open and hands the same selection layer back.
        await f.page.evaluate(() => document.documentElement.setAttribute('data-umininn-player-controls-open', ''));
        await checkCenter(true);
        await f.page.evaluate(() => document.documentElement.removeAttribute('data-umininn-player-controls-open'));
        await checkCenter(!enabled);
        assert.equal(await highlighted.getAttribute('data-player-key'), keys[2]);
        await watch.click(); await overlay.waitFor({ state: 'hidden' });
    }
    await assertIdleNames(f, names);
    await t.test('Escape dismisses the foreground name menu before completing the enlargement editor', async () => {
        const corner = f.page.locator('.player-window-enlarge-corner[data-enlarge-corner="se"]:not([hidden])').first();
        const box = await corner.boundingBox(); assert.ok(box);
        await f.page.mouse.click(box.x + box.width - 1.5, box.y + box.height - 1.5);
        const editor = f.page.locator('#player-position-editor[data-mode="enlarge"]');
        await editor.waitFor({ state: 'visible' });
        await button.click(); await checkbox.focus();
        assert.equal(await checkbox.isVisible(), true);
        await f.page.keyboard.press('Escape');
        assert.equal(await checkbox.isVisible(), false);
        assert.equal(await editor.isVisible(), true);
        await f.page.keyboard.press('Escape');
        assert.equal(await editor.isVisible(), false);
        await settled(f);
    });
    assert.deepEqual(await geometry(f), initial); await assertContinuity(f, before);
});

test('the initial OK frame shows only a matched channel name and responds to delayed metadata, renames and removal', browserCase, async t => {
    const f = await setup(t); if (!f) return;
    let loads = 0;
    await f.page.route('https://ok.ru/videoembed/12345?**', route => {
        loads++;
        return route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>OK fixture</title>' });
    });
    await f.page.evaluate(async () => {
        await syncActivePlayers([]);
        channels = [];
        const frame = document.createElement('iframe');
        frame.id = 'MyFrame'; frame.className = 'full-screen-video';
        frame.src = 'https://ok.ru/videoembed/12345?nochat=1&autoplay=1';
        await new Promise(resolve => {
            frame.onload = () => resolve();
            document.getElementById('multi-stream-container').replaceChildren(frame);
        });
    });
    await assertIdleNames(f, {});
    for (const name of ['測試台', '更新 <b> & ♡', '']) {
        await f.page.evaluate(name => {
            channels = [{ platform: 'at', id: '12345', name: '另一平台' }, { platform: 'ok', id: '123456', name: '另一台' }];
            if (name) channels.push({ platform: 'ok', id: '12345', name });
            pruneActivePlayers();
        }, name);
        await assertIdleNames(f, name ? { 'initial-player': name } : {});
    }
    assert.equal(loads, 1);
    assert.deepEqual(f.errors, []); assert.deepEqual(f.blocked, []);
});

test('top names remain centered beside the current heart or swap shortcut with and without sound controls', browserCase, async t => {
    for (const audioUserscript of [false, true]) await t.test(audioUserscript ? 'sound controls' : 'no userscript', async st => {
        const f = await setup(st, { audioUserscript }); if (!f) return;
        const { keys } = await fixed(f), before = await snapshot(f);
        assert.deepEqual(await visibleNames(f), [...keys].sort());
        await f.page.keyboard.press('Tab'); await heart(f, keys[4]).focus();
        const names = await activeNames(f);
        let state = await nameState(f, keys[4], 'promote-top-right');
        assert.equal(state.text, names[keys[4]]); assert.ok(state.title.includes(state.text));
        assert.equal(state.keyboard, true);
        assertTopCenter(state);
        if (audioUserscript) await capture(f, keys[4], 'normal');
        await actualMouseWindowAction(f, keys[4], 'promote-top-right'); await settled(f);
        assert.deepEqual(await visibleNames(f), [...keys].sort(), 'the enlarged player keeps its corner name too');
        const largeAction = audioUserscript ? 'audio-focus' : 'move';
        await cell(f, keys[4]).locator(`[data-player-action="${largeAction}"]`).focus();
        state = await nameState(f, keys[4], largeAction);
        assert.equal(state.text, names[keys[4]]); assert.equal(state.hidden, false);
        assertTopCenter(state);
        await cell(f, keys[0]).locator('[data-player-action="swap-focus"]').focus();
        state = await nameState(f, keys[0], 'swap-focus');
        assert.equal(state.text, names[keys[0]]);
        assertTopCenter(state);
        await assertAudioContinuity(f, before);
    });
});

test('enlarged names remain centered on the live player through ordinary growth, shrink and main swaps', browserCase, async t => {
    const f = await setup(t, { audioUserscript: true }); if (!f) return;
    const { keys } = await fixed(f), before = await snapshot(f);
    const names = await activeNames(f);
    async function checkLarge(key, span) {
        const layout = await geometry(f);
        assert.equal(layout.items.find(item => item.key === key).span, span);
        assert.deepEqual(await visibleNames(f), [...keys].sort());
        await f.page.keyboard.press('Tab'); await cell(f, key).locator('[data-player-action="audio-focus"]').focus();
        const state = await nameState(f, key, 'audio-focus');
        assert.equal(state.text, names[key]); assert.equal(state.hidden, false);
        assertTopCenter(state);
        for (const peer of keys) assert.equal(await label(f, peer).textContent(), names[peer], 'labels follow channel identity, not its old slot');
    }
    await actualMouseWindowAction(f, keys[2], 'enlarge'); await settled(f); await checkLarge(keys[2], 2);
    await actualMouseWindowAction(f, keys[2], 'enlarge'); await settled(f); await checkLarge(keys[2], 3);
    await actualMouseWindowAction(f, keys[0], 'swap-focus'); await settled(f); await checkLarge(keys[0], 3);
    await actualMouseWindowAction(f, keys[0], 'shrink'); await settled(f); await checkLarge(keys[0], 2);
    await actualMouseWindowAction(f, keys[0], 'shrink'); await settled(f);
    assert.equal((await geometry(f)).items.every(item => item.span === 1), true);
    assert.deepEqual(await visibleNames(f), [...keys].sort());
    await assertAudioContinuity(f, before);
});

test('long names ellipsize symmetrically and do not intercept player or control hit targets', browserCase, async t => {
    const f = await setup(t, { audioUserscript: true }); if (!f) return;
    const { keys } = await fixed(f), before = await snapshot(f), key = keys[0];
    const name = '很長的直播台名稱 <b> 純文字 '.repeat(12).trim();
    await f.page.evaluate(async ({ key, name }) => {
        channels = channels.map(channel => ChannelList.channelKey(channel) === key ? { ...channel, name } : channel);
        await syncActivePlayers(channels);
    }, { key, name });
    await assertIdleNames(f, await activeNames(f));
    const idle = await nameState(f, key, 'promote-top-right');
    assert.equal(idle.textOverflow, 'ellipsis'); assert.ok(idle.scrollWidth > idle.name.width);
    await f.page.keyboard.press('Tab'); await heart(f, key).focus();
    const state = await nameState(f, key, 'promote-top-right');
    assert.equal(state.text, name); assert.equal(state.whiteSpace, 'nowrap'); assert.equal(state.overflow, 'hidden');
    assert.equal(state.textOverflow, 'ellipsis'); assert.ok(state.scrollWidth > state.name.width);
    assertTopCenter(state);
    const hits = await cell(f, key).evaluate(node => ['move', 'audio-focus', 'promote-top-right', 'enlarge', 'close'].map(action => {
        const button = node.querySelector(`[data-player-action="${action}"]`), r = button.getBoundingClientRect();
        return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest('button') === button;
    }));
    assert.ok(hits.every(Boolean), 'the added text cannot cover any existing button');
    assert.equal(await label(f, key).evaluate(node => node.childElementCount), 0, 'channel names stay plain text');
    await capture(f, key, 'long');
    await assertContinuity(f, before);
});

test('a centered name clears all four arrows and inward corners on hover and keyboard focus after resizing', browserCase, async t => {
    const f = await setup(t, { players: 9 }); if (!f) return;
    const before = await snapshot(f);
    await f.page.evaluate(() => {
        document.getElementById('multi-stream-container-wrapper').style.padding = '0';
        document.getElementById('multi-stream-container').style.border = '0';
        channels[4] = { ...channels[4], name: '長台名'.repeat(50) };
        pruneActivePlayers();
    });
    for (const [width, height] of [[1201, 803], [248, 386], [248, 110], [1200, 800]]) {
        const compact = width < 300, short = height < 200;
        await f.page.locator('#more-channels-btn').focus();
        await f.page.evaluate(([w, h]) => fixture.resize(w, h), [width, height]);
        await f.page.waitForTimeout(240);
        const { keys } = await fixed(f, 3), key = keys[4];
        await assertIdleNames(f, await activeNames(f));
        const tile = await cell(f, key).boundingBox();
        for (const keyboard of [false, true]) {
            if (keyboard) {
                await f.page.mouse.move(1990, 1290);
                await f.page.keyboard.press('Tab'); await heart(f, key).focus();
            } else {
                await f.page.mouse.move(tile.x + tile.width / 2, tile.y + tile.height / 2, { steps: 6 });
                await f.page.waitForFunction(key => [...document.querySelectorAll('.player-window-cell')].some(node =>
                    node.dataset.playerKey === key && node.dataset.hovered === 'true'), key);
            }
            await settled(f);
            const state = await nameState(f, key, 'promote-top-right');
            assert.equal(state.hovered, !keyboard);
            if (keyboard) assert.equal(state.keyboard, true);
            for (const action of ['swap-up', 'swap-down', 'swap-left', 'swap-right']) {
                assert.ok(state.controls.some(control => control.action === action), action + ' stays available');
            }
            if (!short && !keyboard) assert.equal(state.controls.filter(control => control.action === 'enlarge-mode').length, 4);
            assertTopCenter(state, { compact, allowHidden: short });
            if (compact && !short) assert.ok(state.name.top > state.tile.top + 3.5, 'the narrow inner tile has room on a second row');
            if (state.name.width) {
                assert.equal(state.textOverflow, 'ellipsis'); assert.ok(state.scrollWidth > state.name.width);
            }
            if (!keyboard && !short) await capture(f, key, 'interior-' + width);
            await f.page.evaluate(() => document.documentElement.setAttribute('data-umininn-player-controls-open', ''));
            const center = f.page.locator(`.player-name-cell[data-player-key=${JSON.stringify(key)}] .player-name-label`);
            await center.waitFor({ state: 'visible' });
            const badge = await center.boundingBox(), top = await label(f, key).boundingBox();
            if (compact) assert.equal(top, null, 'only one copy is shown when the menu badge would crowd the top name');
            else assert.ok(top && top.y + top.height < badge.y, 'even a long menu badge leaves the top name clear');
            await f.page.evaluate(() => document.documentElement.removeAttribute('data-umininn-player-controls-open'));
            await center.waitFor({ state: 'hidden' });
            assertTopCenter(await nameState(f, key, 'promote-top-right'), { compact, allowHidden: short });
        }
        if (compact && !short) {
            // The top row has no up arrow. A second line fits under its
            // shortcuts even when the centered first-line gap is too narrow.
            await heart(f, keys[0]).focus(); await settled(f);
            assertTopCenter(await nameState(f, keys[0], 'promote-top-right'), { compact: true });
        }
    }
    await assertContinuity(f, before);
});

test('top names refresh metadata without replacing labels, animating, capturing audio or touching media', browserCase, async t => {
    const f = await setup(t, { audioUserscript: true }); if (!f) return;
    const { keys, initial } = await fixed(f), key = keys[2], before = await snapshot(f);
    const start = await f.page.evaluate(key => {
        window.savedCornerLabel = document.querySelector(`.player-window-cell[data-player-key="${key}"] .player-window-name`);
        window.cornerTextMutations = 0; window.cornerAnimationCount = 0;
        const animate = Element.prototype.animate;
        Element.prototype.animate = function (...args) { cornerAnimationCount++; return animate.apply(this, args); };
        window.cornerObserver = new MutationObserver(records => { cornerTextMutations += records.length; });
        cornerObserver.observe(savedCornerLabel, { childList: true, characterData: true, subtree: true });
        return fixtureLayoutEvents.length;
    }, key);
    const name = '新台名 <img src=x onerror=alert(1)> & ♡';
    await f.page.evaluate(async ({ key, name }) => {
        channels = channels.map(channel => ChannelList.channelKey(channel) === key ? { ...channel, name } : channel);
        await syncActivePlayers(channels);
    }, { key, name });
    await settled(f);
    assert.equal(await label(f, key).textContent(), name);
    let evidence = await f.page.evaluate(({ key, start }) => ({ same: savedCornerLabel === document.querySelector(`.player-window-cell[data-player-key="${key}"] .player-window-name`),
        children: savedCornerLabel.childElementCount, changes: cornerTextMutations, animations: cornerAnimationCount,
        audio: fixtureLayoutEvents.slice(start).filter(event => event.type === 'umininn-player-layout-before').length }), { key, start });
    assert.equal(evidence.same, true); assert.equal(evidence.children, 0); assert.ok(evidence.changes > 0);
    assert.equal(evidence.animations, 0); assert.equal(evidence.audio, 0);
    await f.page.evaluate(() => { cornerTextMutations = 0; for (let index = 0; index < 10; index++) playerWindowControls.refresh(); });
    await settled(f);
    assert.equal(await f.page.evaluate(() => cornerTextMutations), 0, 'unchanged names do not rewrite their DOM on refresh');
    assert.deepEqual(await geometry(f), initial); await assertContinuity(f, before);
});

test('top labels yield to editors and show a single selected channel even without promotion controls', browserCase, async t => {
    const f = await setup(t); if (!f) return;
    const { keys, initial } = await fixed(f), before = await snapshot(f);
    for (const selector of ['#adjust-player-positions', '#enlarge-player']) {
        await f.page.locator(selector).click();
        assert.equal(await label(f, keys[0]).isVisible(), false);
        await f.page.keyboard.press('Escape'); await settled(f);
        assert.deepEqual(await visibleNames(f), [...keys].sort());
    }
    assert.deepEqual(await geometry(f), initial); await assertContinuity(f, before);
    await f.page.evaluate(() => syncActivePlayers([channels[0]])); await settled(f);
    assert.equal(await heart(f, keys[0]).isVisible(), false);
    await assertIdleNames(f, { [keys[0]]: await f.page.evaluate(() => channels[0].name) });
    await f.page.evaluate(() => { document.documentElement.dataset.playerNames = 'false'; });
    await assertIdleNames(f, {});
});

test('tiny centered labels cannot push icons together or overflow the player when there is no text room', browserCase, async t => {
    const f = await setup(t, { audioUserscript: true }); if (!f) return;
    const before = await snapshot(f);
    await f.page.evaluate(() => {
        document.getElementById('multi-stream-container-wrapper').style.padding = '0';
        document.getElementById('multi-stream-container').style.border = '0'; fixture.resize(132, 180);
    });
    await f.page.waitForTimeout(240); const { keys } = await fixed(f, 3);
    await assertIdleNames(f, await activeNames(f));
    await f.page.keyboard.press('Tab'); await heart(f, keys[0]).focus();
    const controls = await cell(f, keys[0]).evaluate(node => {
        const bounds = node.getBoundingClientRect();
        return ['move', 'audio-focus', 'promote-top-right', 'enlarge', 'close'].map(action => {
            const button = node.querySelector(`[data-player-action="${action}"]`), r = button.getBoundingClientRect();
            return { action, left: r.left, right: r.right, width: r.width, height: r.height,
                inside: r.left >= bounds.left && r.right <= bounds.right && r.top >= bounds.top && r.bottom <= bounds.bottom,
                hit: document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest('button') === button };
        });
    });
    assert.ok(controls.every(value => value.width > 0 && value.height > 0 && value.inside && value.hit), JSON.stringify(controls));
    for (let index = 1; index < controls.length; index++) assert.ok(controls[index - 1].right <= controls[index].left);
    const state = await nameState(f, keys[0], 'promote-top-right');
    assertTopCenter(state, { compact: true, allowHidden: true });
    await capture(f, keys[0], 'tiny');
    await assertContinuity(f, before);
});
