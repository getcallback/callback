// Five made-up people, a post for each, and true sentences about them in the words that people use. No check may refuse or doubt one of them.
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
};
