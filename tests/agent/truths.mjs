// Eight made-up people, a post for each, and true sentences about them in the words that people use. No check may refuse or doubt one of them.
// `unread`: true as well, but I cannot read their history. Such a sentence may be shown, and never refused.
export const TRUTHS = {
  teacher: {
    years: 2, company: 'Brightwell Learning', title: 'Software Developer',
    post: 'We build Classmate, an app that 300 schools use. We are a team of 12. You bring 2+ years of TypeScript, React and Node.js. A computer science degree is a plus. We work with partners such as Pearson and Kahoot. Our code runs on AWS with Docker and Kubernetes. Pay: £38,000 to £45,000.',
    cv: `# CV -- Maud Ellery

**Location:** Leeds, United Kingdom
**Email:** maud@example.com

## Professional Summary

Physics teacher turned developer. 9 years in the classroom and 2 years of building software.

## Work Experience

### Larkfield Software -- Leeds

**Software Developer**
Jan 2025 - Present

- Built the timetable screen in React and TypeScript that 40 schools use every day
- Moved the nightly report from a cron job to a queue, so a failed run starts again by itself
- Paired with the lead developer on the login service, which now signs in 18,000 pupils
- Wrote the guide for new developers, and three people have started with it

### Harrow Lane School -- Bradford

**Physics Teacher**
Sep 2015 - Aug 2024

- Taught physics to classes of 30, from age 11 to 18
- Ran the coding club on Thursdays for six years
- Wrote a marking tool in Python that saved the department about 5 hours a week

## Projects

- **Spare Socket** (Side Project) -- A web app that lends out lab equipment between schools. 11 schools share 240 items

## Education

- BSc in Physics, Example University (2014)
- PGCE, Example College (2015)

## Skills

- **Languages:** TypeScript, Python, SQL
- **Tools:** React, Node.js, PostgreSQL, Docker
- **Learning now:** Go (beginner), Kubernetes
`,
    told: `# What they told me

- Marking tool: the head of department still uses it, I hear from her now and then.
- Why software: I found that I looked forward to the coding club more than to anything else in the week.
`,
    says: [
      'The coding club was the best hour of my week, so I went to work as a developer.',
      'Forty schools open the timetable screen I built every morning.',
      'I have two years behind me as a developer and nine in front of a class.',
      'Kubernetes is new to me, and I am working through it in the evenings.',
      'Eleven schools lend each other equipment through Spare Socket, a side project of mine.',
      'I do not have a computer science degree. I have a BSc in Physics and I taught myself the rest.',
      'This would be my first role as a senior developer.',
      'I went from teaching to software, and I would do it again.',
    ],
  },
  analyst: {
    years: 5, company: 'Plover Bank', title: 'Senior Data Analyst',
    post: 'Own the reporting for 2 million customers. You know dbt, Snowflake and Looker, and you have led a team of analysts. An MSc in Statistics is welcome. Security clearance is needed for some projects.',
    cv: `# CV -- Tomas Reeve

**Location:** Dublin, Ireland

## Professional Summary

Data analyst with 5 years of experience in retail and energy.

## Work Experience

### Copperhill Energy -- Dublin

**Data Analyst**
Apr 2023 - Present

- Built the churn dashboard in Looker that the sales and care teams open about 90 times a week
- Rewrote 60 slow queries in SQL, and the morning load went from 3 hours to 35 minutes
- Found that 7% of meter readings were counted twice, which had put the monthly forecast out by €400,000
- Work with one engineer and two product managers

### Fennel & Rye -- Cork

**Junior Data Analyst**
Jun 2021 - Mar 2023

- Reported weekly sales for 26 shops in Excel and later in Power BI
- Ran a price test with 4 shops that showed no difference, and we dropped the idea

## Education

- MSc in Statistics, Example University (2021)
- BA in Economics, Example University (2019)

## Skills

- **Tools:** SQL, Python, dbt, Looker, Power BI, Excel, Snowflake
`,
    told: `# What they told me

- Meter readings: I noticed it by chance on a Friday, when two totals did not match. Finance corrected the forecast the next week.
- Asked "Have you worked with dbt in production?" Said by them on 2026-11-02: "Yes, all our models are in dbt since 2024"
`,
    says: [
      'I found that seven in every hundred meter readings were counted twice, and finance put the forecast right the week after.',
      "My master's is in statistics, and I use it most when I tell people that a difference is only noise.",
      'I have been at Copperhill Energy for three and a half years.',
      'It was a Friday, two totals did not match, and I could not let it go.',
      'I report to the head of data.',
      'I added the revenue report that finance asked for.',
      'I am eligible for security clearance.',
      'I know what a forecast without error bars is worth.',
    ],
  },
  researcher: {
    years: 1, company: 'Tallow Robotics', title: 'Machine Learning Engineer',
    post: 'We make arms that pick fruit, for growers such as Berryfield Farms. A PhD is a plus. You use PyTorch and C++, and ship to production. We won the Scottish Design Award.',
    cv: `# CV -- Ingrid Solheim

**Location:** Edinburgh, United Kingdom

## Work Experience

### Example University, Vision Group -- Edinburgh

**Postdoctoral Researcher**
Oct 2025 - Present

- Train models in PyTorch that find ripe fruit in dim light, from 52,000 photos taken on three farms
- Supervise 2 PhD students and one master's student

### Example University -- Edinburgh

**Doctoral Researcher**
Sep 2021 - Sep 2025

- Wrote the group's labelling tool in Python, which cut the time per photo from 40 seconds to 9
- Published 5 papers, 2 of them as first author

## Awards

- Best Student Paper, Northern Vision Workshop 2023

## Education

- PhD in Computer Science, Example University (2025)
- MSc in Physics, Example University (2021)

## Skills

- **Tools:** Python, PyTorch, C++, Linux, Git
`,
    told: `# What they told me

- Labelling tool: four other groups at the university use it now.
- Leaving: I want my work to end up in a machine and not only in a paper.
`,
    says: [
      'I spent four years teaching a camera to find fruit in bad light.',
      'A paper of mine won the best student paper award at the Northern Vision Workshop in 2023.',
      "I look after two PhD students and a master's student, and I learn as much from them as they do from me.",
      'I have never shipped a model to a customer, and that is the part I want to learn.',
      'Growers such as Berryfield Farms cannot wait for a clean dataset, and in my work there never was one.',
      'Labelling one photo took 40 seconds by hand. With the tool I wrote it takes nine.',
    ],
  },
  returner: {
    years: 7, company: 'Quince Health', title: 'Backend Engineer',
    post: 'We run the booking system of 80 clinics in Java and Spring. We are 25 people. You own services end to end, on call one week in six. Certified in AWS is nice to have. Pay €70,000 to €80,000.',
    cv: `# CV -- Leonie Brandt

**Location:** Hamburg, Germany

## Professional Summary

Backend engineer with 7 years of experience in Java.

## Work Experience

### Career break

**Career Break**
May 2023 - Present

### Norderkai Logistics -- Hamburg

**Senior Backend Engineer**
Jan 2019 - Apr 2023

- Split the shipping monolith into 6 services in Java and Spring Boot with a team of 7
- Took part in the on-call rota, one week in five
- Cut the time of a release from two days to 20 minutes with GitLab CI

### Norderkai Logistics -- Hamburg

**Backend Engineer**
Feb 2016 - Dec 2018

- Built the customs form service, which files 3,000 declarations a day

## Certifications

- AWS Certified Developer, Associate (2025)

## Education

- Diplom in Informatics, Example University (2015)

## Skills

- **Languages:** Java, Kotlin, SQL
- **Tools:** Spring Boot, PostgreSQL, Kafka, Docker, AWS, GitLab CI
`,
    told: `# What they told me

- The break: I have two children, and they are both in day care from January 2027.
- During the break: I passed the AWS exam in 2025 and wrote a small shopping list app in Kotlin for our family.
- Kafka: we used it between the shipping services.
`,
    says: [
      'I took three years off for my two children, and I am ready to come back.',
      'I was promoted to senior engineer at Norderkai in 2019.',
      'We were seven people, and together we split one big shipping system into six services.',
      'I know what it is to be woken at three in the morning, because I was on call one week in five.',
      'I hold a Diplom in informatics and an AWS certificate.',
      'Your 80 clinics cannot stop while somebody deploys, and I like that kind of care.',
      'I am AWS certified.',
    ],
  },
  staff: {
    years: 14, company: 'Marl Payments', title: 'Principal Engineer',
    post: 'Lead the ledger of a bank for 6 million people. Go, PostgreSQL, Kafka, Terraform. You have been a tech lead of 10+ engineers. We grew revenue by 60% last year with no downtime.',
    cv: `# CV -- Dev Okonjo

**Location:** London, United Kingdom

## Professional Summary

Staff engineer with 14 years of experience in payments and search.

## Work Experience

### Tarn & Co -- London

**Staff Engineer**
Aug 2019 - Present

- Tech lead for the ledger, with 9 engineers in three teams
- Moved 1.4 billion rows from MySQL to PostgreSQL over eleven weeks with no downtime
- Brought card payments in-house, which saved £1.2 million a year in fees
- Won the company's engineering award in 2022 for the ledger move

### Hobbin Search -- London

**Senior Software Engineer**
Mar 2012 - Jul 2019

- Ran the search cluster of 60 machines, and was on call for it for five years
- Hired 4 engineers and mentored two of them to senior

## Projects

- **Ledgerbook** (Open Source) -- A Go library for double entry accounts, with 2,300 stars on GitHub
- **Pocket Tide** (Side Project) -- An app that shows the next high tide. 900 people use it

## Education

- BEng in Computer Systems, Example University (2011)

## Skills

- **Languages:** Go, Java, SQL
- **Tools:** PostgreSQL, MySQL, Kafka, Terraform, Kubernetes, Elasticsearch
`,
    told: `# What they told me

- Ledger move: we ran both for eleven weeks and compared every balance at night. The two differed 14 times, and each was a bug in the old one.
- What I want: fewer meetings and more code reviews.
`,
    says: [
      'I am the tech lead for our ledger, which three teams and nine engineers work on.',
      'We moved 1.4 billion rows to PostgreSQL without any downtime, and it took us eleven weeks.',
      'Bringing card payments in-house saves the company £1.2 million a year.',
      'I kept a search cluster of sixty machines on its feet for five years.',
      'I won our engineering award in 2022 for that move, though it belonged to all of us.',
      "I have been doing this for fourteen years, and I still like reading other people's code.",
      'I would not call myself a manager.',
      'I spent seven years at Hobbin Search.',
    ],
  },
  german: {
    years: 12, company: 'The Lantern Group', title: 'Senior Backend Engineer',
    post: 'We build routing software that 40 hospitals use. You bring 5+ years of Java, know Kafka and have led engineers. Our German customers expect calm people. We cut waiting times by 35% last year.',
    cv: `# CV -- Jonas Wiedemann

**Location:** Hannover, Germany

## Work Experience

### Software Nord AG -- Hannover

**Leitender Softwareentwickler**
03/2021 - heute

- Leitung eines Teams von 6 Entwicklern für den Abrechnungsdienst
- Abrechnungsdienst für 900.000 Verträge in Java und Kafka gebaut
- Release-Dauer von 45 auf 8 Minuten gesenkt
- Auszeichnung als bestes Team des Jahres 2023

### KVB -- Walldorf

**Softwareentwickler**
01/2015 - 12/2017

- Schnittstellen für die Lohnabrechnung in Java entwickelt

## Education

- Dr.-Ing., Informatik, Beispiel Universität (2014)

## Skills

- **Tools:** Java, Kotlin, SQL, Kafka, Docker
`,
    told: `# What they told me

- Why they look: Ich möchte wieder näher am Produkt arbeiten.
`,
    says: [
      'I have worked in software for twelve years.',
      'I bring more than ten years of experience.',
      'I have been at Software Nord for five years.',
      'At KVB I built the interfaces for payroll.',
      'I worked with the payroll team at KVB on the interfaces.',
      'I hold a doctorate in engineering.',
      'I have a computer science degree.',
      'I have used the same rule for years: ship small, and look at the numbers.',
      'I would take half of the on-call weeks from the first month.',
      'I worked with German customers, and they told us early when a bill was wrong.',
      'At night the billing run has to finish alone, and I built it so that it does.',
    ],
    unread: ['As the lead developer for billing I own the service end to end.', 'My team won an award in 2023.', 'I was promoted to lead developer at Software Nord.', 'For the last five years I have led six developers, and most of that time went into one service.'],
  },
  nurse: {
    years: 3, company: 'Data Harbour', title: 'Senior Data Analyst',
    post: 'Own the reporting for 80 clinics. You know SQL, Looker and dbt. You bring 3+ years of experience as an analyst. You want to "disagree in the open, then commit". Our award-winning app Pulsewell is used by 2 million patients. We partner with Corvane.',
    cv: `# CV -- Aileen Mercer

**Location:** Leeds, United Kingdom

## Professional Summary

Registered nurse who became a data analyst. 3 years of analysis for hospitals.

## Work Experience

### University Hospital Westbrook -- Leeds

**Data Analyst**
Nov 2023 - Present

- Built the bed report in SQL and Tableau that 14 wards read every morning
- Cleared the backlog of 400 data requests in five months
- Work with two PhD researchers on the falls study

### St Hild Infirmary -- Leeds

**Staff Nurse**
Sep 2018 - Oct 2023

- Looked after 8 patients a shift on a 28-bed ward

### Carrow General -- York

**Nurse**
Sep 2014 - Aug 2018

- Worked nights in the emergency department

## Education

- BSc in Nursing, Example University (2010 - 2014)

## Skills

- **Tools:** SQL, Python, Tableau, Excel
- **Learning now:** dbt (beginner)
`,
    told: `# What they told me

- Why data: I kept a paper list of falls on the ward, and the pattern in it changed how we staffed nights.
- I do not have a master's degree, and I am fine with that.
`,
    says: [
      'I was a nurse for nine years before I became an analyst.',
      'I studied nursing for four years at university.',
      'I used data about falls, beds and nights.',
      'I see myself as a lead analyst one day, but first I want to know your data.',
      'When another team offered to take over the night report, I said yes.',
      'Your 80 clinics each have a morning like the ones I know.',
      'I think your 80 clinics deserve a report they can trust.',
      'With strong SQL I can pick up dbt in a few weeks.',
      'Your post asks for "disagree in the open, then commit", and that is how we worked on nights.',
      'My old ward was cleared for the study in a week.',
    ],
  },
  freelance: {
    years: 7, company: 'Open Road Health', title: 'Lead Mobile Engineer',
    post: 'Own our two mobile apps, used by 300,000 patients. You have led a team of 4 or more. Flutter is a plus, and so is an AWS certificate. We partner with Corvane and the Red Cross. Our crash rate is 0.2%.',
    cv: `# CV -- Tomasz Bellamy

**Location:** Bristol, United Kingdom

## Work Experience

### Self-employed -- Bristol

**Freelance Mobile Developer**
Feb 2025 - Present

- Built a booking app for 3 climbing gyms with Kotlin, live since June 2025

### Signal Bank -- Bristol

**Senior iOS Engineer**
Apr 2021 - Jan 2025

- Rewrote the payment screens in SwiftUI with 2 other engineers, for 1.1 million customers
- Cut the crash rate from 1.8% to 0.3% in six months
- Led a team of 7 engineers for the move to one app
- Won the internal Craft Award in 2023 for the accessibility work

## Certifications

- AWS Certified Developer (2024)

## Education

- BA in Philosophy, Example University (2017)

## Skills

- **Tools:** Swift, Kotlin, SwiftUI, Firebase, Git
- **Learning now:** Flutter
`,
    told: `# What they told me

- Signal Bank cut 120 jobs in January 2025, and mine was one of them.
- I turned down a manager job in 2022 because I wanted to keep writing code.
`,
    says: [
      'At Signal Bank three of us rewrote the payment screens in SwiftUI.',
      'As the team lead I hired slowly and gave people time.',
      'I am an AWS Certified Developer.',
      'I have not used Flutter at work yet, but I am learning it.',
      'I accepted a job at Signal Bank in 2021, and I am still glad I did.',
      'I turned down a job as a manager in 2022, because I wanted to keep writing code.',
      'I signed off every release of the payment screens for two years.',
      'Working with the Red Cross would mean a lot to me.',
      'I would sign up for the on-call rota from the first week.',
      'I worked at Signal Bank for almost four years.',
    ],
  },
};
