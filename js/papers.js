// The newspapers for the day of the recording that is playing.
// Headlines come from papers/*.json (made by scripts/fetch-papers.py);
// the articles themselves open on the newspaper's own site.

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December'];
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const SECTIONS = {
  front: 'Front page', world: 'World', us: 'U.S.', nyregion: 'New York', business: 'Business',
  opinion: 'Opinion', arts: 'Arts', movies: 'Movies', theater: 'Theater', books: 'Books',
  sports: 'Sports', science: 'Science', style: 'Style', garden: 'Home', travel: 'Travel',
  magazine: 'Magazine', weekinreview: 'Week in Review', realestate: 'Real Estate',
  education: 'Education', health: 'Health', technology: 'Technology',
  obituaries: 'Obituaries', other: 'Other',
};
const ORDER = Object.keys(SECTIONS);

export function longDate(set) {
  if (!set.month) return String(set.year);
  if (!set.day) return `${MONTHS[set.month - 1]} ${set.year}`;
  const weekday = DAYS[new Date(Date.UTC(set.year, set.month - 1, set.day)).getUTCDay()];
  return `${weekday} ${set.day} ${MONTHS[set.month - 1]} ${set.year}`;
}

const cache = {};
function load(file) {
  cache[file] ??= fetch(`papers/${file}`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  return cache[file];
}

const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};
const link = (text, href) => {
  const a = el('a', null, text);
  a.href = href;
  a.target = '_blank';
  a.rel = 'noopener';
  return a;
};
const pad = (n) => String(n).padStart(2, '0');

export function createPapers(mount) {
  let shown = null;
  let section = null; // the New York Times section last picked, kept from day to day

  async function show(set) {
    const key = set ? `${set.year}-${set.month}-${set.day}` : '';
    if (key === shown) return;
    shown = key;
    if (!set) { mount.replaceChildren(); return; }

    // No day known: the paper of the first of the month. No month: the first of the year.
    const paper = { year: set.year, month: set.month || 1, day: set.day || 1 };
    const [nyt, ireland] = await Promise.all([
      load(`nyt-${paper.year}-${pad(paper.month)}-${pad(paper.day)}.json`),
      load(`ireland-${set.year}.json`),
    ]);
    if (key !== shown) return; // tuned away while loading
    mount.replaceChildren(newYorkTimes(paper, nyt), irelandColumn(set, ireland));
  }

  function newYorkTimes(set, data) {
    const col = el('article', 'paper');
    col.append(el('h2', 'masthead', 'The New York Times'), el('p', 'dateline', longDate(set)));

    const y = set.year, m = pad(set.month || 1), d = pad(set.day || 1);
    // A picture of the front page, if one has been saved as papers/front-YYYY-MM-DD.jpg
    const front = document.createElement('img');
    front.className = 'frontpage';
    front.alt = 'Front page';
    front.onerror = () => front.remove();
    front.src = `papers/front-${y}-${m}-${d}.jpg`;
    col.append(front);
    const links = el('p', 'out');
    if (set.month && set.day) {
      links.append(link('The whole paper ↗', `https://timesmachine.nytimes.com/timesmachine/${y}/${m}/${d}/issue.html`));
      links.append(link('Every headline ↗', `https://www.nytimes.com/sitemap/${y}/${m}/${d}/`));
    } else if (set.month) {
      links.append(link(`${MONTHS[set.month - 1]} ${y}, day by day ↗`, `https://www.nytimes.com/sitemap/${y}/${m}/`));
    } else {
      links.append(link(`${y}, month by month ↗`, `https://www.nytimes.com/sitemap/${y}/`));
    }

    if (!data || !data.articles.length) {
      col.append(links);
      return col;
    }

    const groups = {};
    for (const a of data.articles) {
      const s = SECTIONS[a.section] ? a.section : 'other';
      (groups[s] ??= []).push(a);
      if (a.page === 1) (groups.front ??= []).push(a);
    }
    const present = ORDER.filter((s) => groups[s]);
    if (!present.includes(section)) section = present[0];

    const tabs = el('div', 'sections');
    const list = el('ul', 'headlines');
    const fill = () => {
      for (const b of tabs.children) b.setAttribute('aria-pressed', b.dataset.s === section);
      list.replaceChildren(...groups[section].map((a) => {
        const li = el('li');
        li.append(link(a.title, a.url));
        return li;
      }));
      list.scrollTop = 0;
    };
    for (const s of present) {
      const b = el('button', null, SECTIONS[s]);
      b.dataset.s = s;
      b.onclick = () => { section = s; fill(); };
      tabs.append(b);
    }
    fill();
    col.append(tabs, list, links);
    return col;
  }

  function irelandColumn(set, data) {
    const col = el('article', 'paper');
    col.append(el('h2', 'masthead', 'Ireland'));
    col.append(el('p', 'dateline', set.month ? `${MONTHS[set.month - 1]} ${set.year}` : String(set.year)));

    const events = (data?.events || []).filter((e) => !set.month || e.month === set.month);
    if (events.length) {
      const list = el('ul', 'events');
      for (const e of events) {
        const li = el('li', set.day && e.day === set.day ? 'today' : null);
        const when = e.day ? `${e.day} ${MONTHS[e.month - 1].slice(0, 3)}` : MONTHS[e.month - 1].slice(0, 3);
        li.append(el('span', 'when', when), el('span', null, e.text));
        list.append(li);
      }
      col.append(list);
    } else {
      col.append(el('p', 'none', 'Nothing listed.'));
    }

    const links = el('p', 'out');
    links.append(link('The Irish Times archive ↗', 'https://www.irishtimes.com/archive/'));
    links.append(link('RTÉ Archives ↗', 'https://www.rte.ie/archives/'));
    if (data?.source) links.append(link('From Wikipedia ↗', data.source));
    col.append(links);
    return col;
  }

  return { show };
}
