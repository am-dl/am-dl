import { spawnSync } from 'node:child_process';
import { basename, join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { PROVIDERS, addressProblem, country, read, readVars, root } from './env.mjs';

const NOT_UPLOADED = ['PROVIDER', 'BIND_HOST', 'PORT'];

export function problems(vars) {
    const list = [];
    if (vars.PROVIDER?.trim()) list.push('PROVIDER must be blank. "fixture" only shows sample data.');
    if (!vars.MEDIA_USER_TOKEN) list.push('MEDIA_USER_TOKEN is missing.');
    for (const { url } of PROVIDERS) {
        if (!vars[url]) continue;
        const problem = addressProblem(vars[url]);
        if (problem) list.push(`${url}: ${problem}`);
    }
    return list;
}

export async function deploy({ ask, say, run, dir = root }) {
    const vars = readVars(dir);
    const found = problems(vars);
    if (found.length) {
        say('Not ready to deploy:');
        for (const line of found) say(`- ${line}`);
        say('Run npm run setup to fix this.');
        return false;
    }

    const project = /^name\s*=\s*"([^"]+)"/m.exec(read('wrangler.toml', dir))?.[1];
    const secrets = Object.fromEntries(Object.entries(vars).filter(([key, value]) => value && !NOT_UPLOADED.includes(key)));
    say(`Cloudflare Pages project: ${project}`);
    say(`Country: ${country(dir)}`);
    say(`Settings to upload: ${Object.keys(secrets).join(', ')}`);
    say('This replaces the live site and these settings if the project already exists.');
    if (!/^y(es)?$/i.test((await ask('Continue? (y/N) ')).trim())) return false;

    if (!run('vite', ['build']).ok) return false;

    const list = run('wrangler', ['pages', 'project', 'list', '--json'], { capture: true });
    if (!list.ok) {
        say('Could not open your Cloudflare account. Run npx wrangler login, then try again.');
        return false;
    }
    const names = JSON.parse(list.stdout.slice(list.stdout.indexOf('['))).map(item => item['Project Name']);
    if (!names.includes(project) &&
        !run('wrangler', ['pages', 'project', 'create', project, '--production-branch', 'main']).ok) return false;

    // before the deploy, because a Pages site only gets new settings with a new deploy
    if (!run('wrangler', ['pages', 'secret', 'bulk', '--project-name', project], { input: JSON.stringify(secrets) }).ok) return false;
    if (!run('wrangler', ['pages', 'deploy', 'dist', '--project-name', project, '--branch', 'main']).ok) return false;

    say('\nDeployed.');
    return true;
}

const BIN = { vite: 'vite/bin/vite.js', wrangler: 'wrangler/bin/wrangler.js' };

function run(tool, args, { capture, input } = {}) {
    const result = spawnSync(process.execPath, [join(root, 'node_modules', BIN[tool]), ...args], {
        cwd: root, input, encoding: 'utf8',
        stdio: [input === undefined ? 'inherit' : 'pipe', capture ? 'pipe' : 'inherit', 'inherit'],
    });
    return { ok: result.status === 0, stdout: result.stdout || '' };
}

if (basename(process.argv[1] || '') === 'deploy.mjs') {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    const ask = async text => {
        const answer = await rl.question(text);
        rl.close();
        return answer;
    };
    const ok = await deploy({ ask, say: console.log, run });
    rl.close();
    process.exitCode = ok ? 0 : 1;
}
