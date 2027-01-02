import { writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { STOREFRONT_IDS } from '../server/lib/ids.js';
import { PROVIDERS, addressProblem, country, isLocalAddress, read, readVars, root, setCountry } from './env.mjs';

function tokenProblem(value) {
    return /[\s"'`#\\$]/.test(value) ? 'That has a space or quote in it. Copy only the token.' : '';
}

function setLine(text, key, value) {
    const line = new RegExp(`^${key}=.*$`, 'm');
    if (line.test(text)) return text.replace(line, () => `${key}=${value}`);
    return `${text.replace(/\n?$/, '\n')}${key}=${value}\n`;
}

export async function setup({ ask, say, dir = root }) {
    const saved = readVars(dir);
    const next = { PROVIDER: '' };

    async function question(text, key, { check, secret, required, clearable } = {}) {
        const current = next[key] ?? saved[key] ?? '';
        const hint = !current ? '' : secret ? ' [saved, Enter to keep]' : ` [${current}]`;
        for (;;) {
            const answer = (await ask(`${text}${hint}: `)).trim();
            if (clearable && answer === '-') return next[key] = '';
            const value = answer || current;
            const problem = value ? check?.(value) : required ? 'This one is needed.' : '';
            if (!problem) return next[key] = value;
            say(`  ${problem}`);
        }
    }

    say('Press Enter to keep the value in [ ].\n');
    next.COUNTRY = country(dir);
    const place = await question('Country of your Apple Music account, two letters', 'COUNTRY', {
        check: value => Object.hasOwn(STOREFRONT_IDS, value.toLowerCase()) ? '' : 'Use the two letters from your Apple Music links, like us or gb.',
    });
    delete next.COUNTRY;

    say('\nSign in at https://music.apple.com, open the browser\'s developer tools (F12),');
    say('then Application or Storage > Cookies, and copy the value of media-user-token.');
    await question('media-user-token', 'MEDIA_USER_TOKEN', { check: tokenProblem, secret: true, required: true });

    say('\nNow your media services. Press Enter to skip one, or type - to remove a saved one.');
    for (const { label, url, token } of PROVIDERS) {
        if (await question(`${label}, address`, url, {
            check: value => addressProblem(value, { local: true }), clearable: true,
        })) {
            await question(`${label}, token (if it has one)`, token, {
                check: tokenProblem, secret: true, clearable: true,
            });
        }
    }

    let text = (read('.dev.vars', dir) || read('.env.example', dir)).replace(/\r\n/g, '\n');
    for (const [key, value] of Object.entries(next)) text = setLine(text, key, value);
    writeFileSync(join(dir, '.dev.vars'), text, { mode: 0o600 });
    setCountry(place.toLowerCase(), dir);

    say('\nSaved in .dev.vars, and the country in country.js. Keep .dev.vars private.');
    if (PROVIDERS.some(({ url }) => isLocalAddress(next[url]))) {
        say('Next: npm run build, then npm run preview.');
        say('A media service on a local address does not work with npm run deploy.');
    } else say('Next: npm run deploy');
}

if (basename(process.argv[1] || '') === 'setup.mjs') {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    let done = false;
    rl.on('close', () => {
        if (done) return;
        console.log('\nStopped. Nothing was saved.');
        process.exit(1);
    });
    await setup({ ask: text => rl.question(text), say: console.log });
    done = true;
    rl.close();
}
