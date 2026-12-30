// Every proper job gets through: made-up posts against the search that the first meeting writes for three people.
// "+" has to be shown, "." has to be left out, "?" is for whoever reads the title next.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { keepKinds } from '../../agent/wishes.mjs';
import { loadYaml } from '../../engine/lib/yaml-document.mjs';
import { buildPortals, normalizeAnswers } from '../../engine/onboard-write.mjs';
import { countryCodeOf, isPlaceIn } from '../../engine/providers/_country.mjs';
import { buildLocationFilter } from '../../engine/scan.mjs';
import { buildTitleFilter } from '../../engine/title-keywords.mjs';
import { answersFor, readForm } from '../../web/src/lib/you/start.mjs';

const TEMPLATE = readFileSync(new URL('../../templates/portals.example.yml', import.meta.url), 'utf8');
const base = { name: 'Asha Rao', email: 'asha@example.com', goal: '', rules: [], working: true, remote: true };
const searchOf = ([form, cv]) => {
  const { title_filter: titles, location_filter: places } = loadYaml(keepKinds(buildPortals(TEMPLATE, normalizeAnswers({ ...answersFor(readForm(form).want), spend_tier: 'standard' })), cv));
  return { title: buildTitleFilter(titles), place: buildLocationFilter(places) };
};
const PEOPLE = [
  // In Bengaluru, and would move to Germany (anywhere), Amsterdam or London.
  [{ ...base, country: 'India', cities: ['Bengaluru', 'Germany', 'Amsterdam', 'London'], tracks: ['backend', 'ai', 'platform'], years: 5, permits: { India: 'free', Germany: 'need', Netherlands: 'need', 'United Kingdom': 'need' } }, 'Python, Go, PostgreSQL, Kubernetes'],
  // Laid off in Austin, and would work anywhere in the United States.
  [{ ...base, country: 'United States', cities: ['Austin', 'United States'], tracks: ['backend', 'fullstack', 'platform'], years: 7, permits: { 'United States': 'tied' }, working: false }, 'Java, Spring, TypeScript, React'],
  // A new graduate in Berlin.
  [{ ...base, country: 'Germany', cities: ['Berlin'], tracks: ['backend', 'frontend', 'data'], years: 0, permits: { Germany: 'need' }, working: false }, 'TypeScript, React, Python'],
].map(searchOf);
const at = (country, cities, track, years, cv) => searchOf([{ ...base, country, cities, tracks: [track], years, permits: { [country]: 'free' } }, cv]);
const ONE_PLACE = {
  Lagos: at('Nigeria', ['Lagos'], 'fullstack', 2, 'JavaScript, React, Node.js'),
  'São Paulo': at('Brazil', ['São Paulo'], 'data', 3, 'SQL, Python'),
  Seattle: at('United States', ['Seattle'], 'frontend', 6, 'TypeScript, React'),
  Leeds: at('United Kingdom', ['Leeds'], 'platform', 5, 'Terraform, Python'),
  Munich: at('Germany', ['Munich'], 'backend', 8, 'Java, Kotlin'),
  Hyderabad: at('India', ['Hyderabad'], 'ai', 4, 'Python, PyTorch'),
};
const each = (cases, shows) => assert.deepEqual(cases.flatMap(([who, yes, no]) => [...yes.filter((name) => !shows(ONE_PLACE[who], name)).map((name) => `${who}, never shown: ${name}`), ...no.filter((name) => shows(ONE_PLACE[who], name)).map((name) => `${who}, shown: ${name}`)]), []);
const inPlace = ({ place }, name) => place(name, '', 'Engineer', {});

const right = (posts, shows) => {
  const wrong = posts.flatMap(([name, answers, more]) => [...answers].flatMap((want, i) => (want === '?' || shows(PEOPLE[i], name, more) === (want === '+') ? [] : [`person ${i + 1}, ${want === '+' ? 'never shown' : 'shown'}: ${name}`])));
  assert.deepEqual(wrong, []);
};

test('a place where they would work is found in every way a board writes it', () => right([
  ['München', '+.+'], ['Koeln', '+.+'], ['Berlin-Mitte', '+.+'], ['10115 Berlin', '+.+'], ['Berlin, DE', '+.+'], ['Stuttgart, DE', '+.+'], ['Münster', '+.+'], ['Gütersloh, North Rhine-Westphalia, DE', '+.+'], ['Berlin, CT', '.+.'],
  ['Calcutta', '+..'], ['Bombay', '+..'], ['Kozhikode', '+..'], ['London, UK', '+..'], ['London, ON', '...'], ['London, KY', '.+.'], ['London or New York', '++.'],
  ['Pittsburgh', '.+.'], ['Raleigh', '.+.'], ['NYC (Hybrid)', '.+.'], ['NY Office / Remote', '.+.'], ['LA Office', '.+.'], ['Boston Hub', '.+.'], ['US-WA-Seattle', '.+.'], ['Anywhere in the US', '.+.'], ['Remote - US East Coast', '.+.'], ['Remote, US & Canada', '.+.'], ['Remote (Eastern Time)', '.+.'], ['Remote - Canada', '...'],
  ['Globally Remote', '+++'], ['Virtual', '+++'], ['Remote, any time zone', '+++'], ['Remote (GMT+5:30)', '+..'], ['Remote (UTC-1 to UTC+3)', '?.+'], ['Remote (between UTC-1 and UTC+3)', '?.+'], ['Remote between UTC-1 and UTC+3', '?.+'], ['Remote (CET +/- 2 hours)', '?.+'], ['Remote; Berlin', '+?+'],
  ['Warszawa', '...'], ['Seoul, Republic of Korea', '...'], ['Oslo', '...'],
], ({ place }, name) => place(name, '', 'Backend Engineer', {})));

test('a title is found when it is their work, also when it does not say which', () => right([
  ['Member of Technical Staff', '+++'], ['MTS 2', '+++'], ['Founding Engineer', '+++'],
  ['Staff Engineer', '++.'], ['Lead Engineer - Payments', '++.'], ['Principal Engineer, Storage', '++.'], ['Senior Engineer', '++.'], ['Engineer II', '++.'], ['Technical Lead', '++.'], ['Senior Developer', '++.'],
  ['Python Developer', '+.+'], ['Senior Software Engineer (Java / Python)', '++?'], ['Backend Engineer (.NET / Python)', '+?+'], ['Full Stack Engineer, JavaScript', '?++'], ['Golang Developer', '+..'], ['Senior Java Developer', '.+.'], ['Spring Boot Developer', '.+.'], ['NLP Engineer', '+..'], ['Production Engineer', '++.'], ['SWE III', '+++'],
  ['Full-Stack-Entwickler', '?++'], ['Junior Entwickler (m/w/d)', '..+'], ['Berufseinsteiger Softwareentwicklung', '?.+'], ['IT-Trainee', '..+'], ['Web Developer', '.?+'],
  ['Lead Mechanical Engineer', '...'], ['Senior Electrical Engineer II', '...'], ['Lead Engineer HVAC', '...'], ['Account Executive', '...'], ['Staff Accountant', '...'],
], ({ title }, name) => title(name)));

test('a remote title counts where they live, and not in another country', () => right([
  ['Bengaluru, India', '+..'], ['Austin, TX', '.+.'], ['Toronto, Canada', '...'],
], ({ place }, name) => place(name, '', 'Senior Backend Engineer - Remote', {})));

test('the place in the address of a post counts when its label only counts places', () => right([
  ['Munich', '+.+'], ['Austin-TX', '.+.'], ['Tokyo-Japan', '...'],
], ({ place }, name) => place('5 Locations', `https://acme.wd1.myworkdayjobs.com/en-US/jobs/job/${name}/Backend-Engineer_R1`, 'Backend Engineer', {})));

test('a country is known by its other names, and a US town with a German name is in the US', () => {
  for (const [name, code] of [['Cabo Verde', 'CV'], ['East Timor', 'TL'], ['Republic of Korea', 'KR'], ['The Netherlands', 'NL']]) assert.equal(countryCodeOf(name), code, name);
  for (const [place, inUs] of [['Mannheim, PA', true], ['Berlin, CT', true], ['Mannheim', false], ['Munich, DE', false], ['Dublin', null]]) assert.equal(isPlaceIn(place, new Set(['US'])), inUs, place);
});

test('a suburb or a district is in its city', () => each([
  ['Munich', ['Unterföhring', 'Garching bei München', 'Ismaning, Bayern'], []], ['Lagos', ['Ikeja', 'Victoria Island', 'Lekki, Lagos State'], []],
  ['São Paulo', ['Barueri', 'Osasco - SP', 'SP - Vila Olímpia'], []], ['Hyderabad', ['Gachibowli', 'HITEC City', 'Secunderabad'], []], ['Seattle', ['Bellevue, WA', 'Redmond, WA'], []],
], inPlace));

test('a clock beside "remote" is read by any of its names, and work from home is remote', () => each([
  ['Lagos', ['Remote (WAT ± 3 hours)', 'Remote (GMT±1)'], ['Remote (PST ± 2 hours)']], ['Hyderabad', ['Remote (IST +/- 2 hours)'], ['Remote (EST ± 2 hours)']],
  ['Leeds', ['Nationwide - home working', 'Home based, UK', 'UK - working from home'], []],
], inPlace));

test('a place of the same name in another country is not theirs', () => each([
  ['Hyderabad', ['Hyderabad, Telangana', 'Hyderabad, TS, India'], ['Hyderabad, Pakistan', 'Hyderabad, Sindh']], ['Lagos', ['Lagos, Lagos State'], ['Lagos, Portugal', 'Lagos, Faro', 'Lagos de Moreno, Jalisco']],
  ['Leeds', ['Leeds, West Yorkshire'], ['Leeds, AL', 'Leeds, Alabama']], ['Seattle', ['Seattle, Washington'], ['Perth, WA, Australia']], ['Munich', [], ['Munich, ND']],
], inPlace));

test('a remote job for the people of some states is for those who live there', () => each([
  ['Seattle', ['Remote (must be based in WA or OR)', 'Remote - US only', 'Remote, US'], ['Remote (must be based in CA or NY)', 'Remote (TX residents only)']],
], inPlace));

test('the same work is found under each of its usual names', () => each([
  ['Lagos', ['MERN Stack Developer', 'Web Developer', 'Junior Full Stack Developer', 'Junior Software Engineer', 'Application Developer'], ['Senior Accountant', 'Web Designer']],
  ['São Paulo', ['Data & Insights Analyst', 'Analista de MIS', 'Product Analyst', 'Reporting Analyst'], ['Analista Financeiro', 'Analista de RH']],
  ['Seattle', ['Sr. UI Developer', 'JavaScript Engineer', 'Web Developer', 'Design Systems Engineer'], ['UX Researcher', 'Junior Web Developer']],
  ['Leeds', ['DevSecOps Engineer', 'Software Engineer - Developer Platform', 'Build & Release Engineer', 'Linux Engineer'], ['Civil Engineer', 'Support Agent']],
  ['Munich', ['Entwickler Serveranwendungen', 'Server-Side Engineer', 'Programmierer'], ['Vertriebsingenieur', 'Bauingenieur']],
  ['Hyderabad', ['Research Engineer, Speech', 'Deep Learning Engineer', 'Applied AI Scientist'], ['Sales Engineer']],
], ({ title }, name) => title(name)));

test('a remote job for a whole region is for everybody who lives in it, in every way a board writes the region', () => {
  const shows = (country, city, place) => at(country, [city], 'backend', 5, '').place(place, '', 'Engineer', {});
  const wrong = [
    ['United Arab Emirates', 'Dubai', ['Remote - GCC', 'Remote (Gulf region)', 'Remote - Middle East and North Africa'], ['Remote - APAC', 'Remote - Benelux']],
    ['France', 'Paris', ['Télétravail total - Europe', 'EU Remote (any EU country)', 'Remote (EEA)', 'Europe (remote), paid in EUR', 'Remote - Europe or UK'], ['Remote - Nordics', 'Remote - Europe (excluding EU)', 'Remote, select EU countries', 'Hybrid - Europe']],
    ['Mexico', 'Mexico City', ['Américas - remoto, pago en USD', 'Remoto en toda América Latina', 'LATAM (contractor)', 'Remote - Jalisco'], ['Remote - South America']],
    ['Germany', 'Berlin', ['Remote DACH-Region', 'Europaweit remote', 'Remote innerhalb der EU'], ['Remote - CEE']],
    ['Poland', 'Warsaw', ['Remote - Central and Eastern Europe', 'Remote - CEE'], ['Remote - DACH']],
    ['Sweden', 'Stockholm', ['Remote (Nordic countries)', 'Remote - Scandinavia'], ['Remote - Baltics']],
    ['Australia', 'Sydney', ['Remote - ANZ', 'Remote - APJ', 'Remote - NSW'], ['Remote - SEA']],
    ['Singapore', 'Singapore', ['Remote - South-East Asia', 'Remote - ASEAN'], ['Remote - ANZ']],
    ['Canada', 'Toronto', ['Remote - Ontario', 'Remote - British Columbia'], ['Remote - Ontario, CA 91761', 'Remote - Latin America']],
    ['United States', 'Austin', ['Remote - Americas'], ['Remote - Central and Eastern Europe', 'Remote - Central Asia']],
  ].flatMap(([country, city, yes, no]) => [...yes.filter((place) => !shows(country, city, place)), ...no.filter((place) => shows(country, city, place))].map((place) => `${city}: ${place}`));
  assert.deepEqual(wrong, []);
});

test('a place whose name holds a country, or that a state or a postcode follows, is where it says it is', () => {
  const wrong = [
    ['Mexico', 'Guadalajara', ['Guadalajara, Jalisco, Mexico', 'New York or Mexico'], ['Albuquerque, New Mexico (Hybrid)', 'Mexico, MO']],
    ['Ireland', 'Dublin', ['Dublin, Ireland', 'Ireland or Northern Ireland'], ['Belfast, Northern Ireland', 'Dublin, CA 94568', 'Dublin, OH 43017-1234, USA']],
    ['France', 'Paris', ['Paris 75008', '75001 Paris'], ['Paris, TX 75460']],
    ['United Kingdom', 'Birmingham', ['Belfast, Northern Ireland', 'Birmingham, B1 1AA'], ['Birmingham, AL 35203', 'Birmingham, Alabama']],
    ['Lebanon', 'Beirut', ['Beirut, Lebanon', 'Lebanon'], ['Lebanon, PA', 'Lebanon, TN 37087', 'Lebanon, New Hampshire']],
    ['Panama', 'Panama City', ['Panama City, Panama', 'Panama, PA'], ['Panama City, FL', 'Panama City Beach, Florida']],
    ['Georgia', 'Tbilisi', ['Tbilisi, Georgia', 'Batumi, Georgia', 'Remote, Georgia'], ['Atlanta, Georgia', 'Atlanta, GA']],
    ['Guinea', 'Conakry', ['Conakry, Guinea'], ['Port Moresby, Papua New Guinea', 'Guinea-Bissau']],
    ['Jersey', 'Saint Helier', ['Saint Helier, Jersey'], ['Jersey City, NJ', 'Remote - New Jersey']],
    ['Jamaica', 'Kingston', ['Kingston, Jamaica'], ['Kingston, ON', 'Jamaica, NY']],
    ['Brazil', 'Joinville', ['Joinville, SC'], ['Brazil, IN']],
    ['Australia', 'Sydney', ['Sydney, NSW', 'New South Wales'], ['Sydney, NS']],
  ].flatMap(([country, city, yes, no]) => {
    const { place } = at(country, [city], 'backend', 5, '');
    return [...yes.filter((name) => !place(name, '', 'Engineer', {})), ...no.filter((name) => place(name, '', 'Engineer', {}))].map((name) => `${city}: ${name}`);
  });
  assert.deepEqual(wrong, []);
});

test('a city is found by its name in the language of the country, and by the letters people write for it', () => {
  const missed = [
    ['Saudi Arabia', 'Riyadh', ['Ar Riyad, Saudi Arabia', 'الرياض، السعودية']], ['United Arab Emirates', 'Dubai', ['Dubayy', 'DIFC']], ['Lebanon', 'Beirut', ['Beyrouth']],
    ['Ireland', 'Dublin', ['Baile Átha Cliath']], ['Canada', 'Toronto', ['GTA / Hybrid']], ['Turkey', 'Istanbul', ['İstanbul']], ['Vietnam', 'Ho Chi Minh City', ['HCMC', 'Saigon']], ['Poland', 'Wroclaw', ['Wrocław']], ['Egypt', 'Cairo', ['Le Caire']],
  ].flatMap(([country, city, names]) => names.filter((name) => !at(country, [city], 'backend', 5, '').place(name, '', 'Engineer', {})));
  assert.deepEqual(missed, []);
});

test('testing, and software inside devices, are kinds of work of their own', () => {
  const titles = { testing: at('Germany', ['Berlin'], 'testing', 7, 'Python, Java, SQL').title, embedded: at('France', ['Paris'], 'embedded', 5, 'C, C++').title, backend: at('Germany', ['Berlin'], 'backend', 5, 'Python').title };
  const wrong = [
    ['testing', ['QA Analyst II', 'Quality Assurance Engineer, Payments', 'Software Developer in Test (SDET)', 'Performance Test Engineer', 'Test Automation Developer', 'Engineer II, Test Infrastructure', 'Release QA Specialist', 'Sr QA Tester', 'Senior Software Quality Engineer', 'Softwaretester (m/w/d)', 'Testautomatisierung Engineer'],
      ['Penetration Tester', 'QC Inspector', 'Quality Assurance Technician - Food Safety', 'Backend Engineer', 'Latest Engineering Jobs']],
    ['embedded', ['Embedded Software Engineer', 'Firmware Engineer II', 'C++ Developer, Embedded Linux', 'BSP Engineer', 'IoT Engineer', 'Ingénieur Logiciel Embarqué (H/F)'], ['Embedded Finance Partner Manager', 'Backend Engineer', 'Embedded Analytics Consultant']],
    ['backend', ['Backend Engineer'], ['QA Engineer', 'Firmware Engineer', 'Embedded Software Engineer']],
  ].flatMap(([who, yes, no]) => [...yes.filter((title) => !titles[who](title)), ...no.filter((title) => titles[who](title))].map((title) => `${who}: ${title}`));
  assert.deepEqual(wrong, []);
});

test('a job for a beginner, in security, on phones or with data is found by the other names it has', () => {
  const missed = [
    [at('Ireland', ['Dublin'], 'backend', 0, 'Java'), ['Jr. Full Stack Developer', 'Jr Software Engineer']],
    [at('United Arab Emirates', ['Dubai'], 'security', 6, ''), ['IT Security Specialist', 'Threat Hunter', 'SOC Shift Lead', 'Network & Security Engineer']],
    [at('Mexico', ['Mexico City'], 'mobile', 5, 'Kotlin'), ['Ingeniero de Software Mobile', 'Programadora de Apps Móviles']],
    [at('France', ['Paris'], 'data', 5, 'SQL'), ['Développeur ETL', 'Développeuse Data']],
    [at('Canada', ['Montreal'], 'backend', 5, 'Java'), ['Ingénieur logiciel']],
  ].flatMap(([{ title }, titles]) => titles.filter((name) => !title(name)));
  assert.deepEqual(missed, []);
  assert.equal(at('Mexico', ['Mexico City'], 'mobile', 5, 'Kotlin').title('Desarrollador Android Jr.'), false, 'and is not for somebody with years of work');
});

test('a job for a student is not for somebody with years of work, and a job for a leader not for somebody new', () => {
  const wrong = [
    ['France', 'Paris', 'data', 5, ['Data Engineer', 'Data Engineer, Early-Stage Startup'], ['Alternance - Data Engineer', 'Stage Data Engineering - 6 mois', 'Data Engineer (Stagiaire)', 'Apprenti Data Engineer', 'Chief Data Engineering Officer']],
    ['Spain', 'Madrid', 'backend', 5, ['Ingeniero de Software'], ['Prácticas Ingeniero de Software', 'Becario Desarrollador Software']],
    ['Brazil', 'São Paulo', 'backend', 5, ['Desenvolvedor de Software'], ['Estágio em Desenvolvedor de Software', 'Estagiária Software Developer']],
    ['Italy', 'Milan', 'backend', 5, ['Sviluppatore Software'], ['Tirocinio Sviluppatore Software', 'Stage - Sviluppatore Software']],
    ['Poland', 'Warsaw', 'backend', 5, ['Programista Python'], ['Stażysta Programista Python', 'Praktykant Programista Python', 'Młodszy Programista Python']],
    ['Germany', 'Berlin', 'backend', 5, ['Software Engineer', 'Chief Software Architect'], ['Working Student Software Engineering', 'Software Engineer Azubi', 'Graduate Software Engineer', 'Director, Software Engineering', 'Trainee Software Engineer']],
    ['Germany', 'Berlin', 'backend', 14, ['Director, Software Engineering'], []],
    ['Ireland', 'Dublin', 'backend', 0, ['Graduate Software Engineer', 'Trainee Software Engineer', 'Junior/Senior Software Developer', 'Member of Technical Staff'], ['Senior Software Engineer', 'Staff Software Engineer', 'Lead Software Engineer', 'Software Engineer, Engineering Team Lead']],
    ['France', 'Paris', 'backend', 0, ['Développeur Logiciel Junior'], ['Développeur Logiciel Confirmé']],
  ].flatMap(([country, city, track, years, yes, no]) => {
    const { title } = at(country, [city], track, years, 'Python');
    return [...yes.filter((name) => !title(name)), ...no.filter((name) => title(name))].map((name) => `${city}, ${years} years: ${name}`);
  });
  assert.deepEqual(wrong, []);
  const { title } = searchOf([{ ...base, country: 'France', cities: ['Paris'], tracks: ['backend'], years: 0, working: false, permits: { France: 'free' } }, 'Python']);
  assert.equal(title('Stage Développeur Python'), true, 'somebody who has had no job yet may take one');
});

test('a post that names only a ward or a quarter is in its city, and not when it names another city', () => {
  const wrong = [
    ['Tokyo', ['Minato-ku', 'Roppongi, Minato-ku', '渋谷区', '東京都港区', '千代田区丸の内'], ['大阪市北区', '名古屋市港区', 'Minato-ku, Nagoya']],
    ['Osaka', ['大阪市北区', 'Umeda'], ['渋谷区']],
    ['Seoul', ['Gangnam-gu', '강남구'], ['부산']], ['Jakarta', ['Kuningan, Jaksel', 'SCBD'], ['Surabaya']], ['Manila', ['BGC, Taguig'], ['Cebu City']],
    ['São Paulo', ['Pinheiros'], ['Recife']], ['Mexico City', ['Coyoacán'], ['Monterrey']], ['Johannesburg', ['Fourways', 'JHB'], ['Durban']],
    ['Cape Town', ['Kaapstad, Suid-Afrika', 'Century City'], ['Century City, Los Angeles', 'East London, Eastern Cape']],
    ['Pune', ['Poona', 'Balewadi', 'EON IT Park'], ['Whitefield']], ['Bengaluru', ['Manyata Tech Park'], ['Kothrud']], ['Hyderabad', ['Jubilee Hills'], ['BKC, Mumbai']],
    ['Bogotá', ['Chapinero'], []], ['Kraków', ['Cracow', 'Zabłocie'], ['Mokotów']], ['Istanbul', ['Kadıköy'], ['Ankara']],
  ].flatMap(([city, yes, no]) => {
    const { place } = at('New Zealand', [city], 'backend', 5, ''); // at home, every place in the country is read
    return [...yes.filter((name) => !place(name, '', 'Engineer', {})), ...no.filter((name) => place(name, '', 'Engineer', {}))].map((name) => `${city}: ${name}`);
  });
  assert.deepEqual(wrong, []);
});

test('remote for people in the country, and a region in the title of a remote job, are read in every language I know', () => {
  const wrong = [
    ['Japan', 'Tokyo', ['フルリモート（国内在住）', '在宅勤務可', 'リモートワーク（日本国内どこでも）'], ['大阪市 リモート不可']], ['India', 'Pune', [], ['フルリモート（国内在住）']],
    ['South Korea', 'Seoul', ['재택근무'], []], ['Spain', 'Madrid', ['Remoto (todo el país)'], []], ['Brazil', 'Recife', ['Remoto - todo o território nacional'], []],
    ['Netherlands', 'Utrecht', ['Remote (landelijk)'], []], ['Germany', 'Berlin', ['100% remote, landesweit'], []],
    ['South Africa', 'Cape Town', [['London, UK', 'Data Scientist, Growth (EMEA remote)'], ['London, UK', 'Data Scientist, EMEA', { isRemote: true }]], [['London, UK', 'Data Scientist, EMEA'], ['London, UK', 'Data Scientist (Remote)', { isRemote: true }], ['London, UK', 'Data Scientist (EMEA remote)', { workplaceType: 'hybrid' }]]],
    ['Mexico', 'Monterrey', [['Austin, TX', 'Engineer (Remote - LATAM)']], [['Austin, TX', 'Engineer (Remote - EMEA)']]],
  ].flatMap(([country, city, yes, no]) => {
    const { place } = at(country, [city], 'backend', 5, '');
    const lets = (post) => { const [where, title = 'Engineer', offer = {}] = [post].flat(); return place(where, '', title, offer); };
    return [...yes.filter((post) => !lets(post)), ...no.filter(lets)].map((post) => `${country}: ${post}`);
  });
  assert.deepEqual(wrong, []);
});

test('a job for a student is shown to somebody who has had none yet, in the words of their country, and to nobody else', () => {
  const wrong = [
    ['Germany', ['Working Student Software Engineering', 'Werkstudent (m/w/d) Software Engineering']], ['Canada', ['Software Engineer Co-op', 'Stagiaire - Développeur logiciel']], ['United Kingdom', ['Apprentice Software Engineer']],
    ['France', ['Alternance - Développeur Web', 'Alternance Data Engineer', 'Apprenti Développeur']], ['the Netherlands', ['Stagiair Software Engineer', 'Afstudeerstage Software Engineer']], ['Italy', ['Stagista Software Developer']],
    ['Poland', ['Praktykant Software Engineer']], ['Sweden', ['Exjobb Software Engineering', 'Examensarbete - Software Engineer']], ['Spain', ['Becaria Desarrollo Software']], ['Brazil', ['Estagiário de Software']],
    ['Indonesia', ['Magang Software Engineer']], ['Japan', ['Software Engineer インターンシップ']], ['South Korea', ['Backend 개발 인턴']], ['Vietnam', ['Thực tập sinh Developer']], ['Turkey', ['Stajyer Yazılım Mühendisi']], ['Romania', ['Stagiar Software']], ['South Africa', ['Software Developer Learnership']],
  ].flatMap(([country, titles]) => [[0, false], [5, true]].flatMap(([years, working]) => {
    const { title } = searchOf([{ ...base, country, cities: ['Springfield'], tracks: ['backend', 'fullstack', 'data'], years, working, permits: { [country]: 'free' } }, '']);
    return titles.filter((name) => title(name) !== !working).map((name) => `${country}, ${years} years: ${name}`);
  }));
  assert.deepEqual(wrong, []);
});

test('a city is found under its whole name, without its accents and with its own region, and not where only a part of the name is the same', () => {
  const wrong = [
    ['Canada', 'London', ['London, ON', 'London, Ontario, Canada'], ['London, KY']], ['Canada', 'Cambridge', ['Cambridge, ON'], ['Cambridge, MA']], ['United Kingdom', 'London', ['London, UK'], ['London, ON']],
    ['Spain', 'Santiago de Compostela', ['Santiago de Compostela, Galicia'], ['Santiago de Chile']], ['Mexico', 'Santiago de Querétaro', ['Santiago de Querétaro, Qro.', 'Queretaro'], []], ['Colombia', 'Cali', ['Santiago de Cali'], ['Cali, CA']],
    ['Dominican Republic', 'Santiago', ['Santiago de los Caballeros'], ['Santiago de Chile', 'Santiago, Chile']], ['Chile', 'Santiago', ['Santiago de Chile'], ['Santiago de los Caballeros', 'Santiago de Cali']],
    ['Mexico', 'Mérida', ['Merida, Yucatan'], ['Merida, Venezuela']], ['Brazil', 'Goiânia', ['Goiania, GO'], []], ['Portugal', 'Porto', ['Porto', 'Oporto'], ['Porto Alegre', 'Porto Velho']], ['United Kingdom', 'York', ['York'], ['New York, NY']],
    ['Canada', 'Halifax', ['Hamilton, ON', 'London, ON', 'Red Deer, AB'], ['Ontario, CA', 'Tijuana, BC']], ['India', 'Coimbatore', ['Chennai, TN'], ['Nashville, TN']], ['Australia', 'Sydney', ['Geelong, VIC', 'Perth, WA'], ['Seattle, WA']],
  ].flatMap(([country, city, yes, no]) => {
    const { place } = at(country, [city], 'backend', 5, '');
    return [...yes.filter((name) => !place(name, '', 'Engineer', {})), ...no.filter((name) => place(name, '', 'Engineer', {}))].map((name) => `${city}, ${country}: ${name}`);
  });
  assert.deepEqual(wrong, []);
});

test('somebody who leads engineers is shown such jobs and none for engineers without a team, and everybody else is shown none of them', () => {
  const [lead, younger, engineer, sre] = [at('India', ['Pune'], 'leading', 13, 'Java, Go'), at('India', ['Pune'], 'leading', 7, 'Java'), at('India', ['Pune'], 'backend', 13, 'Java, Go'), at('India', ['Pune'], 'platform', 13, 'Go')];
  const theirs = ['Engineering Manager II, Payments', 'Software Development Manager', 'SDM III - Last Mile', 'Manager, Software Engineering (Java)', 'Manager 2, Engineering - Search', 'Development Manager - Java', 'Engineering Lead (People Manager)', 'Senior Manager, Platform Engineering'];
  const higher = ['Head of Engineering', 'Director of Engineering', 'VP of Engineering'];
  const nobodys = ['Facilities Engineering Manager', 'Sales Engineering Manager', 'Engineering Manager - HVAC & Utilities', 'Engineering Manager (Mechanical)', 'Product Manager, Engineering Productivity', 'Technical Program Manager III', 'Business Development Manager', 'Talent Acquisition Manager - Engineering', 'Manager - Production Engineering (Plant)', 'Training & Placement Manager - Engineering College'];
  const engineers = ['Senior Software Engineer (Java)', 'Backend Developer', 'Software Engineer, Secrets Manager'];
  const wrong = (who, yes, no) => [...yes.filter((name) => !who.title(name)), ...no.filter((name) => who.title(name))];
  assert.deepEqual([wrong(lead, [...theirs, ...higher], [...nobodys, ...engineers]), wrong(younger, theirs, higher), wrong(engineer, engineers, [...theirs, ...higher, ...nobodys])], [[], [], []]);
  assert.deepEqual(wrong(sre, ['Site Reliability Engineer', 'SRE Manager (Player/Coach)'], ['Manager, Site Reliability Engineering', 'Head of Infrastructure', 'Sales Engineer, Observability', 'Site Engineer (Rail Infrastructure)']), []);
  const abroad = [['Germany', 'Leiterin Softwareentwicklung (m/w/d)', 'Leiterplattenentwickler'], ['France', 'Responsable Développement Logiciel', 'Responsable Développement Commercial'], ['Spain', 'Gerente de Desarrollo de Software', 'Gerente de Ventas'], ['Brazil', 'Coordenador de Desenvolvimento de Sistemas', 'Gerente de Projetos'], ['Poland', 'Kierownik Zespołu Programistów', 'Kierownik Magazynu'], ['the Netherlands', 'Hoofd Softwareontwikkeling', 'Hoofd Inkoop'], ['Italy', 'Responsabile Sviluppo Software', 'Responsabile Vendite']];
  assert.deepEqual(abroad.flatMap(([country, yes, no]) => wrong(at(country, ['Springfield'], 'leading', 12, ''), [yes], [no])), []);
  assert.deepEqual(abroad.flatMap(([country, yes]) => wrong(at(country, ['Springfield'], 'backend', 12, ''), [], [yes])), []);
});

test('embedded work and testing are found in the languages I know, and a title for two levels is for both', () => {
  const wrong = [
    ['Poland', 'embedded', ['Starszy Inżynier Oprogramowania Wbudowanego', 'Programista Systemów Wbudowanych'], ['Handlowiec - Systemy Wbudowane']], ['Germany', 'embedded', ['Steuergeräte-Softwareentwickler'], ['Elektroniker Steuergeräte']],
    ['France', 'testing', ['Analyste Test et Recette'], ['Analyste Crédit']], ['Germany', 'testing', ['Testentwickler (m/w/d)'], ['Testfahrer']], ['the Netherlands', 'testing', ['Testengineer'], ['Testpiloot']], ['Poland', 'testing', ['Specjalista ds. Testów'], ['Specjalista ds. Sprzedaży']],
    ['South Africa', 'data', ['Junior/Intermediate Data Scientist', 'Junior to Mid Data Engineer'], ['Junior Data Scientist']],
  ].flatMap(([country, track, yes, no]) => {
    const { title } = at(country, ['Springfield'], track, 5, '');
    return [...yes.filter((name) => !title(name)), ...no.filter((name) => title(name))].map((name) => `${country}: ${name}`);
  });
  assert.deepEqual(wrong, []);
});

test('a vice president or a director is not shown before ten years of work, and an associate at a bank is', () => {
  const [some, many] = [6, 12].map((years) => at('India', ['Pune'], 'backend', years, ''));
  assert.deepEqual(['VP, Software Engineering', 'Vice President - Software Engineer', 'Associate Vice President - Software Engineer'].map((name) => [some.title(name), many.title(name)]), [[false, true], [false, true], [true, true]]);
});

test('a place is read however a board writes it: a list of cities, an office code, a country in brackets or another spelling', () => {
  const all = Object.fromEntries(['India', 'United States', 'United Kingdom', 'Germany', 'Italy', 'Switzerland', 'Cyprus'].map((country) => [country, at(country, [country], 'backend', 5, '')]));
  const cases = {
    India: [['IN-MH-MUMBAI-NEON BUILDING', 'IND.DEL.Home Office', 'London, Montreal, Bangalore'], ['IN-Indianapolis', 'Fort Wayne, IN', 'London, Montreal']],
    'United States': [['SF, NYC', 'SEA, NYC', 'NYC-Privy', 'US-Chicago', 'US-Remote; US-Chicago', 'Toronto, Chicago, Atlanta'], ['San Francisco, Córdoba, Argentina', 'British Columbia, Ontario, New Brunswick', 'Coventry (GB)']],
    'United Kingdom': [['London, Montreal, Singapore', 'Paris, London', 'Coventry (GB)', 'Remote Roles - EMEA'], ['London, Ontario, Canada, Montreal', 'New London, CT', 'Remote Roles - APAC']],
    Germany: [['Hybrid - London, Berlin', 'Cologne', 'Norddeutschland (Remote)'], ['London, Paris', 'Wilmington (DE), London, Paris']],
    Italy: [['Milan', 'Roma', 'Verona (IT); Remote'], ['Milan, MI', 'Naples, FL']], Switzerland: [['Geneva'], ['Geneva, IL']], Cyprus: [['Nicosia'], ['Athens']],
  };
  assert.deepEqual(Object.entries(cases).flatMap(([who, [yes, no]]) => [...yes.filter((name) => !inPlace(all[who], name)).map((name) => `${who}, never shown: ${name}`), ...no.filter((name) => inPlace(all[who], name)).map((name) => `${who}, shown: ${name}`)]), []);
});

test('from seven years on, a vice president who is an engineer by title is shown, because at a bank that is a grade', () => {
  const [some, more] = [6, 8].map((years) => at('India', ['Pune'], 'backend', years, '').title);
  assert.deepEqual(['Lead Software Engineer : Vice President', 'Senior Software Engineer, VP', 'Vice President, Software Engineering'].map((name) => [some(name), more(name)]), [[false, true], [false, true], [false, false]]);
});

test('someone who leads engineers finds directors and vice presidents of each kind of engineering, and none of another trade', () => {
  const { title } = at('India', ['Pune'], 'leading', 14, '');
  assert.deepEqual(['VP, Engineering', 'Vice President, Software Engineering', 'Director - AI Engineering', 'Director, Back-end Engineering', 'Manager, SW Engineering'].filter((name) => !title(name)), []);
  assert.deepEqual(['Director, Legal Engineering', 'Director, Field Engineering', 'VP, Business Development', 'Director, Product Management'].filter(title), []);
});

test('a software job stays in when its team or its office has the name of another trade, and that trade stays out unless their CV has it', () => {
  const [java, process] = ['Java', 'Java, Process Engineer at Vellum'].map((cv) => at('Germany', ['Berlin'], 'backend', 6, cv).title);
  assert.deepEqual(['Software Engineer, Manufacturing Engineering', 'Software Engineer, Data Center Engineering', 'Software Engineer, Poland Development Center', 'Website Engineer II'].filter((name) => !java(name)), []);
  assert.deepEqual(['Manufacturing Engineer II', 'Senior Engineer, Mechanical Engineering', 'Data Center Engineer II', 'Site Engineer II', 'Land Development Engineer II', 'Process Engineer II'].filter(java), []);
  assert.equal(process('Process Engineer II'), true);
});

test('the work of somebody in a country with a language of its own is found by its usual titles there', () => {
  const wrong = [
    ['Sweden', 'Stockholm', 'backend', ['Systemutvecklare till Fintech', 'Senior utvecklare', 'Mjukvaruingenjör'], ['Affärsutvecklare', 'CNC-operatör']], ['Sweden', 'Stockholm', 'platform', ['Plattformsingenjör', 'Molningenjör'], ['Byggingenjör']],
    ['Denmark', 'Copenhagen', 'backend', ['Softwareudvikler', 'Erfaren udvikler'], ['Forretningsudvikler']], ['Norway', 'Oslo', 'backend', ['Systemutvikler', 'Senior utvikler'], ['Forretningsutvikler']], ['Finland', 'Helsinki', 'backend', ['Ohjelmistokehittäjä', 'Senior-kehittäjä'], ['Myyntipäällikkö']],
    ['Japan', 'Tokyo', 'backend', ['バックエンドエンジニア（決済）', 'サーバーサイドエンジニア', 'ソフトウェアエンジニア'], ['営業職', 'フロントエンドエンジニア', 'バックエンドエンジニア採用担当']], ['Japan', 'Tokyo', 'ai', ['機械学習エンジニア', 'AIエンジニア'], ['施工管理']],
    ['South Korea', 'Seoul', 'backend', ['백엔드 개발자', '서버 개발자 (Kotlin)'], ['영업 담당자', '프론트엔드 개발자']], ['China', 'Shanghai', 'backend', ['后端开发工程师', '软件工程师'], ['销售经理', '前端工程师']], ['Taiwan', 'Taipei', 'data', ['資料工程師', '數據分析師'], ['業務專員']],
    ['Vietnam', 'Hanoi', 'backend', ['Lập trình viên Backend', 'Kỹ sư phần mềm'], ['Nhân viên kinh doanh']], ['Turkey', 'Istanbul', 'backend', ['Yazılım Mühendisi', 'YAZILIM GELİŞTİRME UZMANI', 'Kidemli Yazilim Muhendisi'], ['İnşaat Mühendisi']],
    ...['Czechia', 'Czech Republic'].map((name) => [name, 'Prague', 'backend', ['Softwarový inženýr', 'Vývojář (backend)'], ['CNC programátor']]), ['Hungary', 'Budapest', 'backend', ['Szoftverfejlesztő', 'Senior fejlesztő'], ['Üzletfejlesztő']], ['Romania', 'Bucharest', 'testing', ['Inginer Testare Software'], ['Inginer Constructor']], ['Indonesia', 'Jakarta', 'backend', ['Programmer'], ['Programmatic Ads Buyer']],
    ['Brazil', 'São Paulo', 'data', ['Especialista em Engenharia de Dados'], ['Engenharia Civil Pleno']],
  ].flatMap(([country, city, track, yes, no]) => {
    const { title } = at(country, [city], track, 5, '');
    return [...yes.filter((name) => !title(name)), ...no.filter((name) => title(name))].map((name) => `${country}, ${track}: ${name}`);
  });
  assert.deepEqual(wrong, []);
});

test('newer and rarer names of the same work are found too', () => {
  const wrong = [
    ['Israel', 'security', 7, 'Python', ['Senior Security Researcher', 'Vulnerability Researcher', 'Threat Researcher', 'SOC Engineer', 'Privacy Engineer'], ['Market Researcher', 'Security Guard']],
    ['United States', 'ai', 6, 'Python', ['Inference Engineer', 'Agent Engineer', 'Post-Training Engineer', 'ML Lead'], ['Insurance Agent', 'AI Sales Lead']], ['Switzerland', 'research', 6, 'Python', ['ML Researcher'], ['UX Researcher']],
    ['France', 'mobile', 6, 'Swift, SwiftUI', ['Swift Developer', 'Senior Swift Engineer'], ['SWIFT Payments Analyst']], ['India', 'testing', 5, 'Java', ['QE Engineer', 'SDE in Test', 'Test Architect'], ['Quality Inspector']],
    ['Germany', 'embedded', 7, 'C', ['Low-Level Software Engineer', 'Yocto Engineer', 'Flight Software Engineer'], ['Truck Driver']], ['Canada', 'data', 5, 'SQL', ['Data Modeler', 'Data Developer', 'DWH Engineer', 'Senior dbt Developer'], ['Data Entry Clerk', 'DBT Therapist']], ['France', 'security', 5, 'Python', ['SIEM Engineer', 'Exploit Developer'], ["Technicien d'exploitation", "Chargé d'exploitation transport", 'Siemens PLC Programmer']],
    ['Canada', 'frontend', 5, 'React', ['Next.js Developer', 'User Interface Engineer'], ['User Researcher']], ['Philippines', 'backend', 0, 'Java', ['Junior Programmer'], ['Programmatic Specialist']], ['Netherlands', 'leading', 13, 'Java', ['Teamlead Software Development', 'Team Lead Backend', 'VP, Software Engineering'], ['Team Lead Sales']],
  ].flatMap(([country, track, years, cv, yes, no]) => {
    const { title } = at(country, ['Springfield'], track, years, cv);
    return [...yes.filter((name) => !title(name)), ...no.filter((name) => title(name))].map((name) => `${country}, ${track}: ${name}`);
  });
  assert.deepEqual(wrong, []);
});

test('an engineer of another trade stays out however the title is turned, and a software team with such a name stays in', () => {
  const [java, devices, once] = [at('India', ['Pune'], 'backend', 6, 'Java'), searchOf([{ ...base, country: 'India', cities: ['Pune'], tracks: ['backend', 'embedded'], years: 6, permits: { India: 'free' } }, 'C++']), at('India', ['Pune'], 'backend', 6, 'Java. Mechanical Engineer at Vellum')].map(({ title }) => title);
  assert.deepEqual(['Senior Engineer - Mechanical Design', 'Lead Engineer, Electrical', 'Senior Engineer - Piping', 'Staff Engineering Technician', 'Senior Engineer - Quality', 'Supplier Quality Engineer II', 'Analog Design, Staff Engineer', 'Senior Technical Support Engineer II'].filter(java), []);
  assert.deepEqual(['Staff Engineer, Search Quality', 'Senior Engineer, Trust & Safety', 'Senior Engineer, Service Mesh', 'Software Engineer, Electrical Design Tools', 'Senior Data Engineer II, Supplier Risk', 'Staff Engineer, Developer Tooling', 'Production Engineer II'].filter((name) => !java(name)), []);
  assert.deepEqual([devices('Senior Engineer - Electronics'), java('Senior Engineer - Electronics')], [true, false]);
  assert.deepEqual([once('Senior Engineer - Mechanical Design'), once('Senior Engineer - Piping')], [true, false]);
});
