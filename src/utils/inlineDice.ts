export interface InlineRollResult {
    expression: string;
    label: string;
    total: number;
    detail: string;
    outcome?: string;
}

function randomDie(faces: number): number {
    const buffer = new Uint32Array(1);
    const limit = Math.floor(4294967296 / faces) * faces;
    do {
        crypto.getRandomValues(buffer);
    } while (buffer[0] >= limit);
    return (buffer[0] % faces) + 1;
}

export function rollInlineExpression(expression: string, label: string, rollDie: (faces: number) => number = randomDie, coinflip = false): InlineRollResult | null {
    const clean = expression.replace(/\s+/g, '');
    const chanceMatch = clean.match(/^1d100<=(\d+)$/i);
    if (chanceMatch) {
        const threshold = Number(chanceMatch[1]);
        const value = rollDie(100);
        return {
            expression,
            label,
            total: value,
            detail: `d100 = ${value}`,
            outcome: value <= threshold ? `成功（≤ ${threshold}%）` : `未命中（> ${threshold}%）`
        };
    }

    if (coinflip || (clean === '1d2' && /硬币|coin/i.test(label))) {
        const value = rollDie(2);
        return {
            expression,
            label,
            total: value,
            detail: value === 1 ? '正面' : '反面',
            outcome: value === 1 ? '正面' : '反面'
        };
    }

    const tokenRegex = /([+-]?)(\d*d\d+|\d+)/gi;
    const tokens: string[] = [];
    let matchedLen = 0;
    let total = 0;
    let match: RegExpExecArray | null;
    while ((match = tokenRegex.exec(clean)) !== null) {
        if (match.index !== matchedLen) return null;
        matchedLen += match[0].length;
        const sign = match[1] === '-' ? -1 : 1;
        const body = match[2].toLowerCase();
        if (body.includes('d')) {
            const [rawCount, rawFaces] = body.split('d');
            const count = Math.min(50, Math.max(1, rawCount ? Number(rawCount) : 1));
            const faces = Math.min(1000, Math.max(2, Number(rawFaces)));
            if (!Number.isInteger(count) || !Number.isInteger(faces)) return null;
            const rolls = Array.from({ length: count }, () => rollDie(faces));
            const sum = rolls.reduce((acc, v) => acc + v, 0);
            total += sign * sum;
            const prefix = tokens.length ? (sign < 0 ? ' - ' : ' + ') : (sign < 0 ? '-' : '');
            tokens.push(`${prefix}[${rolls.join(', ')}]`);
        } else {
            const val = Number(body);
            if (!Number.isFinite(val)) return null;
            total += sign * val;
            const prefix = tokens.length ? (sign < 0 ? ' - ' : ' + ') : (sign < 0 ? '-' : '');
            tokens.push(`${prefix}${val}`);
        }
    }
    if (!tokens.length || matchedLen !== clean.length) return null;
    return {
        expression,
        label,
        total,
        detail: `${tokens.join('')} = ${total}`
    };
}
