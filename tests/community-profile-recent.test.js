const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'js', 'community', 'community-profile.js'), 'utf8');
const loadCardsSource = source.slice(source.indexOf('    async function loadCards(profile) {'), source.indexOf('\n    function ', source.indexOf('    async function loadCards(profile) {')));

function setup(cards) {
    let buttons = [];
    let elements = [];
    const filters = {
        querySelector() { return buttons.find(button => button.active) || null; },
        querySelectorAll() { return buttons; },
        set innerHTML(html) {
            buttons = [...html.matchAll(/data-grade-filter="([^"]+)"/g)].map((match, index) => {
                const button = {
                    dataset: { gradeFilter: match[1] },
                    active: index === 0,
                    classList: {
                        add() { button.active = true; },
                        remove() { button.active = false; }
                    },
                    setAttribute() {},
                    addEventListener(_name, listener) { this.listener = listener; },
                    click() { this.listener(); }
                };
                return button;
            });
        }
    };
    const grid = {
        replaceChildren() { elements = []; },
        set innerHTML(html) {
            elements = html.split('|').filter(Boolean).map(id => ({ dataset: { cardId: id } }));
        },
        querySelectorAll() { return elements; },
        append(element) {
            elements.splice(elements.indexOf(element), 1);
            elements.push(element);
        }
    };
    const context = {
        cardFilters: filters, cardGrid: grid, cardEmpty: {}, collection: {}, collectionTitle: {},
        collectionNotice: {}, isOwner: true, isAdmin: false, activeCards: new Map(),
        setMessage() {},
        client: {
            from() {
                return {
                    select() { return this; },
                    eq() { return this; },
                    async order() { return { data: cards }; }
                };
            },
            storage: { from() { return { getPublicUrl(path) { return { data: { publicUrl: path } }; } }; } }
        },
        window: {
            profileFollows: { setCardCount() {} },
            communityFavorites: {
                cardMarkup(card) { return `${card.id}|`; },
                async refreshCounts() {}
            },
            escapeStoreHTML(value) { return value; }
        }
    };
    vm.runInNewContext(`${loadCardsSource}\nthis.loadCards = loadCards;`, context);
    return {
        load: () => context.loadCards({ id: 'owner' }),
        select: grade => buttons.find(button => button.dataset.gradeFilter === grade).click(),
        selected: () => buttons.find(button => button.active).dataset.gradeFilter,
        ids: () => elements.filter(element => !element.hidden).map(element => element.dataset.cardId)
    };
}

test('refresh preserves Recent and reorders a card after its photo changes', async () => {
    const cards = [
        { id: 'old', name: 'Old', grade: 'PSA 10', photo_path: 'old.jpg', created_at: '2025-01-01T00:00:00Z' },
        { id: 'new', name: 'New', grade: 'Raw', photo_path: 'new.jpg', created_at: '2025-02-01T00:00:00Z' }
    ];
    const app = setup(cards);
    await app.load();
    app.select('recent');
    assert.deepEqual(app.ids(), ['new', 'old']);
    cards[0].photo_updated_at = '2025-03-01T00:00:00Z';
    await app.load();
    assert.equal(app.selected(), 'recent');
    assert.deepEqual(app.ids(), ['old', 'new']);
});

test('refresh falls back to All Cards when the selected grade disappears', async () => {
    const cards = [{ id: 'card', name: 'Card', grade: 'Raw', photo_path: 'card.jpg', created_at: '2025-01-01T00:00:00Z' }];
    const app = setup(cards);
    await app.load();
    app.select('Raw');
    cards[0].grade = 'PSA 10';
    await app.load();
    assert.equal(app.selected(), 'all');
    assert.deepEqual(app.ids(), ['card']);
});
