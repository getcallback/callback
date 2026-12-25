// Six made-up people, with the mess real histories have, and one made-up post each. Every name, company and figure is invented.
export const PEOPLE = {
  graduate: {
    form: { name: 'Nila Farrow', email: 'nila@example.com', phone: '+91 90000 00001', github: 'github.com/example-nila', linkedin: '', country: 'India', cities: ['Pune', 'Bengaluru'], remote: true, timezone: 'Asia/Kolkata', tracks: ['backend', 'fullstack'], years: 0, goal: '₹9 lakh fixed', floor: '₹6 lakh fixed', start: '1 July 2026', rules: ['No bond or training agreement, where leaving early costs money'],
      more: [{ words: 'i liked the hostel thing most because people really used it. want to build things that people use and learn from good seniors', on: '2026-12-20', ask: 'What do you want more of?' }] },
    cv: `# CV -- Nila Farrow

**Location:** Pune, India
**Email:** nila@example.com
**Phone:** +91 90000 00001
**GitHub:** github.com/example-nila

## Professional Summary

Hardworking and passionate computer engineering student seeking a challenging position in a reputed organization to enhance my skills.

## Work Experience

### Greywater Softech -- Pune

**Intern**
May 2025 - Jul 2025

- Worked on REST APIs in Node.js under guidance of senior developer
- Learned about agile and attended daily standup
- Fixed bugs in the admin panel
- Wrote a script which finds duplicate customer records. it found around 3,100 duplicates and the support team merged them

## Projects

- **Hostel mess app** (Flask, PostgreSQL) -- Web app where students mark if they will eat tomorrow, so the kitchen knows how much to cook. Used by our hostel, 420 students, since January 2026. Team of 3, I did the backend and database
- **Hostel mess app speed** -- The menu page was taking 9 seconds at dinner time. I found that it was doing one query for each student, changed it to one query and added an index, after that it took under 1 second
- **Titanic survival prediction** -- Predicted survival with logistic regression, 78% accuracy
- **To-do app** -- To-do list in React with login
- **Library management system** -- Java and MySQL, 2nd year course project

## Awards

- 2nd place of 64 teams, college hackathon 2025, for a bus tracking app
- Completed 100 days of code

## Education

- B.E. in Computer Engineering, Example College of Engineering (2022 - 2026), CGPA 8.1

## Skills

- **Languages:** Python, Java, C, C++, JavaScript, SQL, HTML, CSS
- **Tools:** Flask, Node.js, React, MySQL, PostgreSQL, Git, VS Code, MS Office, Postman
- **Other:** Leadership, Communication, Teamwork
`,
    told: `# What they told me

- Hostel mess app: The mess manager said they throw away less food now, before it was around 40 kg a day and now it is around 25 kg. He weighs it himself.
- Hostel mess app: At first two students could mark the same meal twice when they pressed the button fast. I put a unique constraint in the database and it stopped.
- Teaching: I help in the 1st year programming lab as teaching assistant, 60 students, since August 2025. It is unpaid.
`,
    job: { title: 'Software Engineer, New Grad (Backend)', company: 'Copperleaf Pay', place: 'Bengaluru, hybrid' },
    post: `Software Engineer, New Grad (Backend)
Copperleaf Pay, Bengaluru (hybrid, 3 days a week in the office)

Copperleaf Pay moves money for 9,000 small shops. When a shopkeeper taps "settle", the money has to arrive once, and only once.

What you will do
- Build and look after backend services in Python and PostgreSQL that record payments and settle them
- Find out why something is slow or wrong, and fix the cause
- Write tests, and review code with engineers who will review yours
- Talk to the support team about what shopkeepers run into

What we look for
- A degree in computer science or a related field, finishing in 2025 or 2026
- One thing you built that people used, and that you can explain down to the database
- Good SQL: you know what an index does and when a query is slow
- Python, Java or Go
- Care about correctness. You ask what happens when a request arrives twice

Nice to have
- An internship
- Docker or a cloud platform

Pay: 12 to 15 lakh fixed.`,
    evaluation: {
      needs: [
        { need: 'Built one thing that people used, explained down to the database', quote: 'One thing you built that people used, and that you can explain down to the database', importance: 'must', match: 'strong', proof: 'The hostel mess app, used by 420 students since January 2026' },
        { need: 'Good SQL, indexes and slow queries', quote: 'you know what an index does and when a query is slow', importance: 'must', match: 'strong', proof: 'Took the menu page from 9 seconds to under 1 second with one query and an index' },
        { need: 'Correctness when a request arrives twice', quote: 'You ask what happens when a request arrives twice', importance: 'must', match: 'strong', proof: 'Stopped the same meal being marked twice with a unique constraint' },
        { need: 'Python, Java or Go', quote: 'Python, Java or Go', importance: 'must', match: 'strong', proof: 'The backend of the mess app is in Flask' },
        { need: 'A degree finishing in 2025 or 2026', quote: 'finishing in 2025 or 2026', importance: 'must', match: 'strong', proof: 'B.E. in Computer Engineering, 2022 to 2026' },
        { need: 'Writing tests', quote: 'Write tests', importance: 'should', match: 'none', proof: null },
        { need: 'Working with a support team', quote: 'Talk to the support team', importance: 'should', match: 'partial', proof: 'The support team merged the 3,100 duplicates the script found' },
        { need: 'An internship', quote: 'An internship', importance: 'nice', match: 'strong', proof: 'Three months at Greywater Softech' },
        { need: 'Docker or a cloud platform', quote: 'Docker or a cloud platform', importance: 'nice', match: 'none', proof: null },
      ],
      strengths: ['They want one thing people used: 420 students use your mess app', 'They ask what happens when a request arrives twice: you met that and fixed it in the database', 'They want someone who finds why a query is slow: 9 seconds to under 1 second'],
      cv_plan: ['Lead with the hostel mess app: who uses it, and what changed in the kitchen', 'Put the slow page and the double marking right after it, because the post asks for both', 'Keep the duplicate records script from the internship', 'Cut Titanic, the to-do app and the library system'],
      level_plan: 'A new graduate role, which is your level. Put the finished app first and the internship second.',
      keywords: ['Python', 'PostgreSQL', 'SQL', 'REST APIs', 'Flask', 'backend', 'indexes', 'queries', 'payments', 'testing', 'code review', 'Java', 'Git', 'correctness', 'transactions'],
      pay: { stated: '12 to 15 lakh fixed', market: '', ask: '₹12 lakh fixed', found: null, more: '12 to 15 lakh fixed' },
    },
    research: { what_they_do: [{ fact: 'Copperleaf Pay settles card and UPI payments for small shops.', source: 'https://example.com' }], stage: [{ fact: 'It has raised a Series A.', source: 'https://example.com' }], good_signs: [{ fact: 'Its engineers publish what went wrong after an outage.', source: 'https://example.com' }] },
    asked: [{ question: 'Describe a bug you found hard to fix. What was the cause?', options: [], maxLength: 600 }, { question: 'Tell us about something you built that other people used. What was your part?', options: [] }],
  },
  backend: {
    form: { name: 'Owen Tarrant', email: 'owen@example.com', phone: '', github: '', linkedin: 'linkedin.com/in/example-owen', country: 'India', cities: ['Hyderabad'], remote: true, timezone: 'Asia/Kolkata', tracks: ['backend', 'platform'], years: 5, goal: '₹38 lakh fixed', floor: '₹30 lakh fixed', current: '₹21 lakh', notice: 60, rules: ['No IT services or outsourcing companies'],
      leaving: [{ words: 'client keeps changing, i build something and then never see it again. want to stay with one product', on: '2026-12-18', ask: 'Why would you move?' }] },
    cv: `# CV -- Owen Tarrant

**Location:** Hyderabad, India
**Email:** owen@example.com
**LinkedIn:** linkedin.com/in/example-owen

## Professional Summary

Result oriented software engineer with 5 years of experience in Java, Spring Boot and microservices. Good team player.

## Work Experience

### Pinegate Infosystems -- Hyderabad

**Senior Software Engineer**
Aug 2023 - Now

- Responsible for development and maintenance of microservices using Java, Spring Boot for a parcel delivery client
- Involved in migration of monolith to microservices, handled the shipment tracking module
- Responsible for performance improvement of the tracking service. Earlier p95 was 2.4 seconds, now it is 300 ms. This was done with Redis cache and by removing N+1 calls
- Handled Kafka consumer for scan events from the hubs, about 6 million events per day
- Fixed the issue where scan events were lost during deployment by making the consumer idempotent and committing offset after the database write. Before this support got around 200 tickets per week for wrong status, after this it is about 15
- Worked on Kubernetes deployment, Jenkins pipelines
- Participated in code reviews and mentoring of 2 juniors
- Worked with QA team, BA team and client for requirement gathering

### Marrowdale Technologies -- Hyderabad

**Software Engineer**
Jul 2021 - Mar 2023

- Worked on a hotel booking backend in Java and MySQL
- Developed REST APIs for room inventory, rates and booking
- Involved in writing unit tests using JUnit and Mockito, coverage increased from 35% to 70%
- Prepared monthly reports in SQL for the client
- Wrote a nightly job to match payments with bookings. It replaced a manual check of 2 days every month by the accounts team

## Education

- B.Tech in Information Technology, Example Institute of Technology (2017 - 2021)

## Certifications

- Oracle Certified Associate, Java SE 8 Programmer

## Skills

- **Languages:** Java, SQL, Python (basic)
- **Frameworks:** Spring Boot, Hibernate, JUnit, Mockito
- **Data:** MySQL, PostgreSQL, Redis, Kafka
- **Tools:** Docker, Kubernetes, Jenkins, Git, Jira, Postman, Swagger
`,
    told: `# What they told me

- Between March 2023 and August 2023: the company closed our project and let 40 people go. I looked for work for four months.
- Scan events: we are three people on the tracking service, I am the one who gets called at night when it stops, one week in three.
- Migration of the monolith: I designed the tracking part, the database tables and the switch over. We ran both side by side for one month and compared. The other modules were other people.
`,
    job: { title: 'Senior Backend Engineer, Tracking', company: 'Fennel Freight', place: 'Remote, India or Europe' },
    post: `Senior Backend Engineer, Tracking
Fennel Freight, remote (India or Europe)

Fennel Freight tells 1,200 online shops where their parcels are. 30 carriers send us events in 30 different ways, late, twice and out of order. Our job is to say one true thing about each parcel.

What you will own
- The pipeline that takes in carrier events, today 11 million a day, and turns them into one status
- Its reliability. You will set the targets with us and share an on-call rota of five people
- The design of the next version, written down and argued about before it is built

You will fit if you have
- Four or more years of building backend services in Java, Kotlin or Go
- Run an event-driven system in production: Kafka or something like it, with duplicates, retries and ordering
- Made a slow service fast, and can tell us how you measured it
- PostgreSQL in depth
- Clear written English. We work across time zones and write things down

Nice to have
- Kubernetes
- Knowledge of logistics
- You have helped other engineers grow`,
    evaluation: {
      needs: [
        { need: 'Run an event-driven system with duplicates, retries and ordering', quote: 'Run an event-driven system in production: Kafka or something like it, with duplicates, retries and ordering', importance: 'must', match: 'strong', proof: 'Kafka consumer for about 6 million scan events per day, made idempotent, and wrong status tickets went from around 200 to about 15 a week' },
        { need: 'Four or more years of backend services in Java, Kotlin or Go', quote: 'Four or more years of building backend services in Java, Kotlin or Go', importance: 'must', match: 'strong', proof: '5 years of Java and Spring Boot' },
        { need: 'Made a slow service fast and measured it', quote: 'Made a slow service fast, and can tell us how you measured it', importance: 'must', match: 'strong', proof: 'Tracking service p95 from 2.4 seconds to 300 ms' },
        { need: 'Reliability and on call', quote: 'share an on-call rota of five people', importance: 'must', match: 'strong', proof: 'On call one week in three for the tracking service' },
        { need: 'Design of the next version, written down', quote: 'The design of the next version, written down and argued about before it is built', importance: 'should', match: 'partial', proof: 'Designed the tracking part of the migration, the tables and the switch over' },
        { need: 'PostgreSQL in depth', quote: 'PostgreSQL in depth', importance: 'must', match: 'partial', proof: 'PostgreSQL is in the skills list only' },
        { need: 'Kubernetes', quote: 'Kubernetes', importance: 'nice', match: 'partial', proof: 'Worked on Kubernetes deployment' },
        { need: 'Knowledge of logistics', quote: 'Knowledge of logistics', importance: 'nice', match: 'strong', proof: 'Shipment tracking for a parcel delivery client' },
        { need: 'Helped other engineers grow', quote: 'You have helped other engineers grow', importance: 'nice', match: 'partial', proof: 'Mentoring of 2 juniors' },
      ],
      strengths: ['They take in events that come late and twice: you made a consumer for 6 million scan events a day safe against exactly that', 'They want a slow service made fast: p95 went from 2.4 seconds to 300 ms', 'You already work on parcel tracking'],
      cv_plan: ['Lead with the lost scan events: 6 million a day, and tickets from around 200 a week to about 15', 'Put the speed of the tracking service second', 'Bring in the design of the tracking part and the month of running both side by side', 'Bring in on call, one week in three', 'Cut requirement gathering, Jira and the monthly reports'],
      level_plan: 'Senior, one step wider than today: a rota of five and a design that is written down. Put forward the migration you designed.',
      keywords: ['Java', 'Kafka', 'event-driven', 'PostgreSQL', 'Spring Boot', 'idempotent', 'microservices', 'Kubernetes', 'on-call', 'reliability', 'Redis', 'REST APIs', 'logistics', 'performance', 'distributed systems'],
      pay: { stated: null, market: '', ask: '₹38 lakh fixed', found: null, more: null },
    },
    research: { what_they_do: [{ fact: 'Fennel Freight gives online shops one status for each parcel, whichever carrier has it.', source: 'https://example.com' }], stage: [{ fact: 'The company is profitable and has 70 people.', source: 'https://example.com' }], good_signs: [{ fact: 'Design documents are open to the whole company.', source: 'https://example.com' }] },
    asked: [{ question: 'Describe a production incident you were responsible for. What did you change afterwards?', options: [], maxLength: 800 }, { question: 'Why are you interested in Fennel Freight?', options: [], maxLength: 500 }],
  },
  ai: {
    form: { name: 'Mira Castellan', email: 'mira@example.com', phone: '', github: 'github.com/example-mira', linkedin: 'linkedin.com/in/example-mira', country: 'India', cities: ['Bengaluru'], remote: true, timezone: 'Asia/Kolkata', tracks: ['ai', 'forward'], years: 3, goal: '$75,000', floor: '$60,000', notice: 30, rules: ['No consulting companies'],
      leaving: [{ words: 'the founders are moving the product to a chatbot for sales. I want to stay with documents and hard evals', on: '2026-12-19', ask: 'Why would you move?' }], more: [{ words: 'evals, and talking to the people who use it', on: '2026-12-19', ask: 'What do you want more of?' }] },
    cv: `# CV -- Mira Castellan

**Location:** Bengaluru, India
**Email:** mira@example.com
**LinkedIn:** linkedin.com/in/example-mira
**GitHub:** github.com/example-mira

## Professional Summary

AI Engineer. 3 years. LLMs, RAG, agents, evals.

## Work Experience

### Halcyon Desk -- Bengaluru

**AI Engineer**
Feb 2025 - Now

- Built an agent that reads 1,400 loan applications a day and fills the bank's checklist, 87% of checklists go through with no human edit (was 0, all manual)
- Reduced hallucinated fields from 6.2% to 0.7% by making the model cite the page and line for every field, and rejecting any field whose citation does not contain the value
- Built eval harness: 2,300 labelled applications, 41 failure types, runs on every PR in 9 min. Caught 14 regressions before release in 6 months
- Cost per application $0.38 -> $0.09 by prompt caching, a small model for page sorting, and batch for night uploads
- Latency p50 95 s -> 31 s by running the 7 sections in parallel
- Led weekly calls with 3 banks' credit teams to decide what counts as an error
- Migrated from LangChain to plain Python + direct API calls, 4,100 lines -> 900

### Tessel Analytics -- Bengaluru

**Machine Learning Engineer**
Jul 2023 - Jan 2025

- Fine-tuned Llama 3 8B with LoRA for support ticket routing: macro F1 0.71 -> 0.86 on 12k tickets, 38 classes. Joint work with one data scientist
- Built RAG over 60k help articles, hybrid BM25 + embeddings, recall@10 64% -> 91%
- Deployed on 2 A10G GPUs with vLLM, 45 req/s
- A/B test on 10% traffic: ticket reassignment down 23%, rolled out to all
- POC on voice bot, not shipped

## Projects

- **cite-or-drop** (open source, Python) -- Library that rejects any LLM field that has no matching source span. 780 GitHub stars, used in 3 companies I know of
- **Eval reading group** -- Run a monthly reading group on LLM evals, about 35 people

## Education

- B.Tech in Computer Science, Example Institute of Technology (2019 - 2023), CGPA 8.9

## Skills

- **LLM:** Agents, RAG, structured output, prompt caching, evals, LoRA, vLLM, Claude, GPT, Llama
- **ML:** PyTorch, Hugging Face, scikit-learn
- **Backend:** Python, FastAPI, PostgreSQL, pgvector, Redis, Docker, AWS, GitHub Actions
`,
    told: `# What they told me

- Agent for loan applications: I designed and wrote the agent myself, one backend engineer did the upload and the bank's API.
- The 87%: measured over October and November 2026 on all applications, not on a sample.
`,
    job: { title: 'Applied AI Engineer, Claims', company: 'Bramblewood Health', place: 'Remote, worldwide' },
    post: `Applied AI Engineer, Claims
Bramblewood Health, remote, worldwide

Clinics lose weeks arguing with insurers over paperwork. Bramblewood reads the chart, fills the claim and shows the clinician the line in the chart behind every answer. 140 clinics use it.

You will
- Own the agent that fills claims end to end: prompts, tools, evals, cost, speed
- Sit with billing teams at clinics and turn what they call wrong into tests
- Decide when the agent must stop and ask a person

We need
- Two or more years shipping LLM products that people outside your company depend on
- Evals you built yourself, and a release they stopped
- You have cut errors that matter, and can say how you measured them
- Strong Python. We use direct API calls and very little framework
- You write well and enjoy talking to users

Good to have
- Healthcare or another regulated field
- Open source work we can read

$90,000 to $130,000, the same everywhere.`,
    evaluation: {
      needs: [
        { need: 'Shipped LLM products that people outside the company depend on', quote: 'Two or more years shipping LLM products that people outside your company depend on', importance: 'must', match: 'strong', proof: 'Agent that reads 1,400 loan applications a day for banks, 87% with no human edit' },
        { need: 'Evals built by them, and a release they stopped', quote: 'Evals you built yourself, and a release they stopped', importance: 'must', match: 'strong', proof: 'Harness of 2,300 labelled applications, 14 regressions caught before release in 6 months' },
        { need: 'Cut errors that matter, and how they were measured', quote: 'You have cut errors that matter, and can say how you measured them', importance: 'must', match: 'strong', proof: 'Hallucinated fields from 6.2% to 0.7%' },
        { need: 'Strong Python with little framework', quote: 'We use direct API calls and very little framework', importance: 'must', match: 'strong', proof: 'Moved from LangChain to plain Python, 4,100 lines to 900' },
        { need: 'Talking to users and turning errors into tests', quote: 'Sit with billing teams at clinics and turn what they call wrong into tests', importance: 'must', match: 'strong', proof: "Weekly calls with 3 banks' credit teams to decide what counts as an error" },
        { need: 'Cost and speed', quote: 'prompts, tools, evals, cost, speed', importance: 'should', match: 'strong', proof: 'Cost per application from $0.38 to $0.09' },
        { need: 'Healthcare or another regulated field', quote: 'Healthcare or another regulated field', importance: 'nice', match: 'partial', proof: 'Loan applications for banks' },
        { need: 'Open source work', quote: 'Open source work we can read', importance: 'nice', match: 'strong', proof: 'cite-or-drop, 780 GitHub stars' },
      ],
      strengths: ['They show the line behind every answer: you made the model cite the page and line for every field', 'They ask for a release that evals stopped: yours caught 14 regressions in 6 months', 'They use direct API calls: you moved 4,100 lines of LangChain to 900 of plain Python'],
      cv_plan: ['Lead with the loan agent: 1,400 a day and 87% with no human edit', 'Put the fall in hallucinated fields and the citation rule second', 'Give the eval harness its own full line, with the 14 regressions', "Bring in the calls with the banks' credit teams", 'Keep cite-or-drop on the page', 'Cut the voice bot'],
      level_plan: 'Three years against two or more asked. Put forward that you own the agent end to end.',
      keywords: ['LLM', 'agents', 'evals', 'Python', 'prompt caching', 'structured output', 'RAG', 'citations', 'direct API', 'latency', 'cost', 'regulated', 'open source', 'human review', 'claims'],
      pay: { stated: '$90,000 to $130,000', market: '', ask: '$90,000', found: null, more: '$90,000 to $130,000' },
    },
    research: { what_they_do: [{ fact: 'Bramblewood Health fills insurance claims from the chart and shows the line behind every answer.', source: 'https://example.com' }], stage: [{ fact: 'It raised a seed round in 2025.', source: 'https://example.com' }], good_signs: [{ fact: 'The founders ran a billing office before.', source: 'https://example.com' }] },
    asked: [{ question: 'Tell us about an eval that stopped a release. What had gone wrong?', options: [], maxLength: 700 }, { question: 'When should an agent stop and ask a person?', options: [], maxLength: 500 }],
  },
  staff: {
    form: { name: 'Tobias Renn', email: 'tobias@example.com', phone: '', github: '', linkedin: 'linkedin.com/in/example-tobias', country: 'Germany', cities: ['Berlin'], remote: true, timezone: 'Europe/Berlin', tracks: ['platform', 'ai'], years: 12, goal: '€130,000', floor: '€115,000', notice: 90, rules: ['No gambling or crypto companies'],
      leaving: [{ words: 'I have done mobile platforms for a decade. The last two years the part I liked was the model serving. I want that to be the whole job.', on: '2026-12-15', ask: 'Why would you move?' }] },
    cv: `# CV -- Tobias Renn

**Location:** Berlin, Germany
**Email:** tobias@example.com
**LinkedIn:** linkedin.com/in/example-tobias

## Professional Summary

Staff engineer, 12 years, mobile platform and developer experience. Interested in ML infrastructure.

## Work Experience

### Lindwurm Mobility -- Berlin

**Staff Engineer, Mobile Platform**
Mar 2021 - Now

- Set the technical direction for the mobile platform used by 14 product teams and 90 engineers
- Rebuilt the build system on Bazel with remote caching. CI time from 48 minutes to 11, and about 30% lower CI spend
- Started and led the on-device model runtime: ships 6 models (ETA, fraud, ranking) to 11 million phones, with staged rollout and automatic rollback when crash rate or model quality drops
- Wrote the model registry and release service behind it, in Go on Kubernetes. ML teams went from one model release per quarter to one per week
- Cut on-device inference time by 60% by quantising to int8 and moving to the GPU delegate, together with the ML team
- Ran the incident review process. Severity 1 incidents from mobile releases went from 9 in 2021 to 1 in 2024
- Mentored 5 engineers, 2 are now staff
- Chaired the architecture review group, 60+ design docs reviewed

### Oberon Travel -- Berlin

**Senior Android Engineer**
Jun 2017 - Feb 2021

- Led the rewrite of the Android app from Java to Kotlin, 400k lines over 18 months with no feature freeze
- Built the feature flag and experiment service used by all 3 clients, 120 experiments a year
- Crash free sessions from 98.1% to 99.8%

### Oberon Travel -- Berlin

**Android Engineer**
Sep 2015 - May 2017

- Built the offline boarding pass, used 2 million times in its first summer

### Kiefer & Moll Agentur -- Hamburg

**Software Developer**
Oct 2014 - Aug 2015

- Built Android apps for retail clients

## Publications & Talks

- "Shipping models to 11 million phones", talk at a Berlin infrastructure meetup, 2025

## Education

- M.Sc. in Computer Science, Example Technical University (2014)

## Skills

- **Languages:** Kotlin, Java, Go, Python, SQL
- **Platform:** Bazel, Kubernetes, Terraform, AWS, gRPC, Prometheus, Grafana
- **ML:** TensorFlow Lite, ONNX Runtime, quantisation, model registry
- **Mobile:** Android, Jetpack Compose, Gradle
`,
    told: `# What they told me

- Model registry: It started as a two week experiment of mine that one ML team used. 5 ML teams use it now.
- I have not run GPU training clusters. I have run inference on phones, and for one year a small GPU serving pool for the fraud model, 8 nodes, with Triton. We kept p99 under 80 ms.
- Staged rollout: it caught a bad ETA model in March 2025 at 1% of phones and rolled it back in 20 minutes.
`,
    job: { title: 'Staff Engineer, ML Platform', company: 'Quarry & Finch', place: 'Berlin or remote in Germany' },
    post: `Staff Engineer, ML Platform
Quarry & Finch, Berlin or remote in Germany

We help 300 factories see a fault before a machine stops. 25 ML engineers train models here. Today it takes them five weeks to get one into production, and nobody is sure which version runs where.

What we want you to do
- Set the direction for our ML platform: registry, release, serving, monitoring
- Bring the time from trained model to production from weeks to a day
- Make rollouts boring: staged, watched and easy to undo
- Raise the level of the engineers around you

You bring
- Ten or more years in software, some of them as the person who sets the technical direction for several teams
- You built an internal platform that other teams chose to use
- Model serving in production, on Kubernetes
- Go or Python
- You write design documents people read

A plus
- GPU serving, such as Triton or vLLM
- Training infrastructure
- Models that run at the edge`,
    evaluation: {
      needs: [
        { need: 'Built an internal platform other teams chose to use', quote: 'You built an internal platform that other teams chose to use', importance: 'must', match: 'strong', proof: 'Model registry and release service, which 5 ML teams use' },
        { need: 'Shorter time from trained model to production', quote: 'Bring the time from trained model to production from weeks to a day', importance: 'must', match: 'strong', proof: 'ML teams went from one model release per quarter to one per week' },
        { need: 'Staged rollouts that are easy to undo', quote: 'Make rollouts boring: staged, watched and easy to undo', importance: 'must', match: 'strong', proof: 'Staged rollout and automatic rollback to 11 million phones' },
        { need: 'Technical direction for several teams', quote: 'the person who sets the technical direction for several teams', importance: 'must', match: 'strong', proof: 'Technical direction for 14 product teams and 90 engineers' },
        { need: 'Model serving in production, on Kubernetes', quote: 'Model serving in production, on Kubernetes', importance: 'must', match: 'partial', proof: 'A GPU serving pool of 8 nodes for the fraud model, for one year' },
        { need: 'Raise the level of engineers', quote: 'Raise the level of the engineers around you', importance: 'should', match: 'strong', proof: 'Mentored 5 engineers, 2 are now staff' },
        { need: 'Design documents', quote: 'You write design documents people read', importance: 'should', match: 'partial', proof: 'Chaired the architecture review group, 60+ design docs reviewed' },
        { need: 'GPU serving such as Triton', quote: 'GPU serving, such as Triton or vLLM', importance: 'nice', match: 'strong', proof: 'Triton, 8 nodes, p99 under 80 ms' },
        { need: 'Models at the edge', quote: 'Models that run at the edge', importance: 'nice', match: 'strong', proof: '6 models on 11 million phones' },
        { need: 'Training infrastructure', quote: 'Training infrastructure', importance: 'nice', match: 'none', proof: null },
      ],
      strengths: ['They need five weeks brought to a day: your registry took ML teams from one release per quarter to one per week', 'They want rollouts that are easy to undo: yours caught a bad model at 1% of phones and was back in 20 minutes', 'They run models at the edge in factories: you run 6 models on 11 million phones'],
      cv_plan: ['Lead with the model registry and release service, and who uses it', 'Put the on-device runtime with staged rollout second, with the bad model caught at 1%', 'Bring in the GPU serving pool with Triton', 'Keep the Bazel work to one line', 'Shorten the Android years to the experiment service and one more line'],
      level_plan: 'Staff to staff, in a neighbouring field. Put forward the platform for ML teams, and let Android come after it.',
      keywords: ['ML platform', 'model registry', 'model serving', 'Kubernetes', 'Go', 'Python', 'Triton', 'staged rollout', 'rollback', 'monitoring', 'edge', 'GPU', 'MLOps', 'technical direction', 'design documents'],
      pay: { stated: null, market: '', ask: '€130,000', found: null, more: null },
    },
    research: { what_they_do: [{ fact: 'Quarry & Finch predicts faults in factory machines from sensor data.', source: 'https://example.com' }], stage: [{ fact: 'It is a Series B company in Berlin.', source: 'https://example.com' }], good_signs: [{ fact: 'It lets engineers spend a week in a factory every year.', source: 'https://example.com' }] },
    asked: [{ question: 'You come from mobile. Why ML platform, and why now?', options: [], maxLength: 700 }, { question: 'Describe an internal platform you built and how you got teams to adopt it.', options: [] }],
  },
  veteran: {
    form: { name: 'Ines Calloway', email: 'ines@example.com', phone: '', github: '', linkedin: 'linkedin.com/in/example-ines', country: 'Singapore', cities: ['Singapore'], remote: false, timezone: 'Asia/Singapore', tracks: ['backend', 'platform'], years: 14, goal: 'S$260,000', floor: 'S$230,000', current: 'S$215,000', notice: 60, rules: ['No crypto exchanges'],
      leaving: [{ words: 'the ledger is done and stable now. the next two years here are maintenance and I want one more hard build while I am still hands on', on: '2026-12-16', ask: 'Why would you move?' }] },
    cv: `# CV -- Ines Calloway

**Location:** Singapore
**Email:** ines@example.com
**LinkedIn:** linkedin.com/in/example-ines

## Professional Summary

Staff engineer with 14 years of experience across payments, e-commerce and telecom. Strong in distributed systems, databases and leading large technical projects.

## Work Experience

### Tamarind Ledger -- Singapore

**Staff Software Engineer**
Apr 2022 - Now

- Tech lead for the ledger: the double-entry system of record for 3.2 million wallets, about 40 million postings a day
- Led the move of the ledger from one PostgreSQL primary to 16 shards, with no downtime and no lost posting. 9 months, 6 engineers. Before the move we had 4 write outages in 2022, after it none in 2024 and 2025
- Designed the reconciliation service that compares our ledger with 5 partner banks every night. Unmatched money waiting for manual checks went from around S$1.1 million a month to under S$40,000
- Wrote the idempotency layer for all money movement APIs, 23 services use it now. Duplicate payouts 31 in 2022 -> 0 since March 2023
- p99 of the posting API from 420 ms to 85 ms, mostly by batching writes and removing a distributed lock
- Responsible for the yearly disaster recovery exercise with the SRE team, failover time 47 minutes -> 6 minutes
- Wrote 14 design documents, started the weekly design review, mentored 4 engineers (1 promoted to staff)
- Member of the hiring panel, around 120 interviews

### Fenwick Labs -- Singapore

**Founding Engineer**
Jul 2021 - Feb 2022

- First engineer at a 5 person startup for invoice financing. Built the lending backend in Go and the bank integrations
- The company ran out of money and closed in February 2022

### Pallwick Commerce -- Singapore

**Senior Software Engineer**
Mar 2017 - Jun 2021

- Involved in breaking the order monolith (Ruby) into services, I owned checkout and payments
- Checkout success rate 91.5% -> 96.8% by retrying with a second payment provider and fixing timeouts
- Built the promotions engine used on the 11.11 sale, peak 9,400 orders per minute
- Handled on-call for payments, 1 week in 4
- Introduced contract tests between services, with 2 other engineers

### Ostrava Telecom Systems -- Penang

**Software Engineer**
Aug 2014 - Feb 2017

- Worked on the billing mediation system in Java for 2 mobile operators, 600 million call records a day
- Reduced the nightly billing run from 7 hours to 2 hours 40 minutes by partitioning and parallel loads
- Oracle to PostgreSQL migration of the rating database, participated

### Nettle & Crane Consulting -- Kuala Lumpur

**Junior Developer**
Jul 2012 - Jul 2014

- Developed web applications for clients in PHP and MySQL
- Maintained client servers

## Publications & Talks

- "Sharding a ledger without stopping it", talk at a Singapore payments engineering meetup, 2024

## Education

- B.Sc. in Computer Science, Example State University (2008 - 2012)

## Certifications

- AWS Certified Solutions Architect, Associate (2019)

## Skills

- **Languages:** Go, Java, Ruby, SQL, Python, PHP
- **Data:** PostgreSQL, MySQL, Oracle, Kafka, Redis
- **Platform:** Kubernetes, AWS, Terraform, gRPC, Datadog
- **Practices:** Design reviews, incident reviews, on-call, mentoring
`,
    told: `# What they told me

- Sharding the ledger: I wrote the plan and the dual-write and verification tooling myself. The cutover was done by me and 2 SREs over 4 nights.
- Reconciliation service: two engineers built it with me, I did the design and the matching rules.
- I have not managed people. I was offered engineering manager in 2024 and said no.
- Fenwick Labs: we had 3 paying customers when it closed.
- 11.11 sale: the promotions engine was mine, the load tests were done by the platform team.
`,
    job: { title: 'Staff Engineer, Core Banking Ledger', company: 'Marlow Street Bank', place: 'Singapore, hybrid' },
    post: `Staff Engineer, Core Banking Ledger
Marlow Street Bank, Singapore (hybrid, 2 days a week in the office)

Marlow Street is a digital bank with 900,000 customers. Our ledger runs on one database that we have outgrown: month end takes 11 hours, and twice this year a payment was posted two times.

What you will do
- Lead the design of the next ledger and move us to it without a day of downtime
- Make every money movement safe to retry
- Own reconciliation with the national payment system and our card partner
- Work with risk and finance, who will read what you write
- Grow the 9 engineers of the ledger group

What we look for
- Twelve or more years in software, and recent years as the technical lead of a system of record
- You have moved a live database with money in it, and can tell us what went wrong
- Deep PostgreSQL or another relational database
- Go, Java or Kotlin
- Design documents that people outside engineering can follow

Good to have
- Banking or payments under a regulator
- Experience with an audit
- You have hired and mentored senior engineers

S$240,000 to S$300,000 a year, plus bonus.`,
    evaluation: {
      needs: [
        { need: 'Technical lead of a system of record', quote: 'recent years as the technical lead of a system of record', importance: 'must', match: 'strong', proof: 'Tech lead for the ledger of 3.2 million wallets, about 40 million postings a day' },
        { need: 'Moved a live database with money in it', quote: 'You have moved a live database with money in it, and can tell us what went wrong', importance: 'must', match: 'strong', proof: 'Moved the ledger from one PostgreSQL primary to 16 shards with no downtime and no lost posting' },
        { need: 'Every money movement safe to retry', quote: 'Make every money movement safe to retry', importance: 'must', match: 'strong', proof: 'Idempotency layer used by 23 services, duplicate payouts from 31 in 2022 to 0 since March 2023' },
        { need: 'Reconciliation with outside partners', quote: 'Own reconciliation with the national payment system and our card partner', importance: 'must', match: 'strong', proof: 'Reconciliation service against 5 partner banks every night' },
        { need: 'Deep PostgreSQL', quote: 'Deep PostgreSQL or another relational database', importance: 'must', match: 'strong', proof: 'Sharded the PostgreSQL ledger, and brought p99 of the posting API from 420 ms to 85 ms' },
        { need: 'Go, Java or Kotlin', quote: 'Go, Java or Kotlin', importance: 'must', match: 'strong', proof: 'Go at Fenwick Labs, Java at Ostrava Telecom Systems' },
        { need: 'Twelve or more years in software', quote: 'Twelve or more years in software', importance: 'must', match: 'strong', proof: '14 years, from 2012' },
        { need: 'Design documents people outside engineering can follow', quote: 'Design documents that people outside engineering can follow', importance: 'should', match: 'partial', proof: 'Wrote 14 design documents and started the weekly design review' },
        { need: 'Growing the engineers of the group', quote: 'Grow the 9 engineers of the ledger group', importance: 'should', match: 'strong', proof: 'Mentored 4 engineers, 1 promoted to staff' },
        { need: 'Hired and mentored senior engineers', quote: 'You have hired and mentored senior engineers', importance: 'nice', match: 'strong', proof: 'Member of the hiring panel, around 120 interviews' },
        { need: 'Banking or payments under a regulator', quote: 'Banking or payments under a regulator', importance: 'nice', match: 'partial', proof: 'A wallet ledger that settles with 5 partner banks' },
        { need: 'Experience with an audit', quote: 'Experience with an audit', importance: 'nice', match: 'none', proof: null },
      ],
      strengths: ['They have outgrown one database: you moved a ledger from one primary to 16 shards with no downtime', 'A payment was posted twice there: your idempotency layer took duplicate payouts from 31 a year to none', 'They need reconciliation with outside partners: yours compares the ledger with 5 banks every night'],
      cv_plan: ['Lead with the move to 16 shards, with the outages before and after', 'Put the idempotency layer second, because a payment posted twice is their open wound', 'Give the reconciliation service its own line, with the money that waited for manual checks', 'Keep the design documents, the mentoring and the hiring panel together in one line', 'Shorten the years before 2017 to one line each', 'Keep Fenwick Labs to one line'],
      level_plan: 'Staff to staff, in the same field. Put forward that you led the hardest change a ledger can have, and that you stayed hands on.',
      keywords: ['ledger', 'PostgreSQL', 'sharding', 'idempotency', 'reconciliation', 'payments', 'Go', 'Java', 'distributed systems', 'system of record', 'zero downtime', 'design documents', 'mentoring', 'disaster recovery', 'Kafka'],
      pay: { stated: 'S$240,000 to S$300,000 a year', market: '', ask: 'S$260,000', found: null, more: null },
    },
    research: { what_they_do: [{ fact: 'Marlow Street Bank is a digital bank in Singapore for people and small firms.', source: 'https://example.com' }], stage: [{ fact: 'It has a full bank licence and 400 employees.', source: 'https://example.com' }], good_signs: [{ fact: 'Its engineers write publicly about what failed in an incident.', source: 'https://example.com' }] },
    asked: [{ question: 'Tell us about a migration of a live system that went wrong. What did you do?', options: [], maxLength: 800 }, { question: 'How do you grow engineers who are already senior?', options: [], maxLength: 600 }],
  },
  returner: {
    form: { name: 'Leona Marsh', email: 'leona@example.com', phone: '+91 90000 00005', github: 'github.com/example-leona', linkedin: 'linkedin.com/in/example-leona', country: 'India', cities: ['Chennai'], remote: true, timezone: 'Asia/Kolkata', tracks: ['frontend', 'fullstack'], years: 6, goal: '₹32 lakh fixed', floor: '₹24 lakh fixed', start: '4 January 2027', rules: ['No job with regular night calls'],
      more: [{ words: 'accessibility and performance work, the kind where you can measure that it got better for the person using it', on: '2026-12-21', ask: 'What do you want more of?' }] },
    cv: `# CV -- Leona Marsh

**Location:** Chennai, India
**Email:** leona@example.com
**Phone:** +91 90000 00005
**GitHub:** github.com/example-leona
**LinkedIn:** linkedin.com/in/example-leona

## Professional Summary

Frontend developer with 6 years experience in React and TypeScript. Currently on a career break and looking to return.

## Work Experience

### Full-time care for a parent -- Chennai

**Career break**
Since December 2024

### Saltmarsh Retail Tech -- Chennai

**Senior Frontend Engineer**
Jun 2021 - Nov 2024

- Owned the checkout web app (React, TypeScript) for 4 grocery chains, around 250,000 orders a week
- Checkout page load on a mid-range Android phone from 6.8 s to 2.1 s (code splitting, smaller images, removed 3 tracking scripts). Checkout drop-off went from 38% to 29% in the 2 months after
- Built the design system with one designer: 46 components, used by 5 teams
- Made checkout usable with a screen reader and keyboard after an accessibility audit found 61 issues, all 61 closed in 4 months
- Moved the app from Redux to React Query, about 11,000 lines removed
- Was part of the team which migrated from REST to GraphQL
- Interviewed frontend candidates, mentored 2 juniors
- Responsible for release of web app every 2 weeks

### Quillfeather Media -- Chennai

**Frontend Developer**
Jul 2018 - May 2021

- Developed the article page and paywall in React for a news site with 3 million monthly readers
- A/B tested the paywall with the product team, 14 variants, subscriptions from the article page up 18%
- Fixed layout shift on the article page, CLS 0.31 -> 0.04
- Worked on the CMS plugin in Vue
- Daily bug fixing and support of the editors

## Projects

- **a11y-check-action** (open source, TypeScript) -- GitHub Action that runs accessibility checks on every pull request and comments the failures. Written during my break. 140 GitHub stars, 9 contributors
- **Clinic queue board** -- Queue screen for my cousin's dental clinic, React and Firebase, runs on a TV in the waiting room since March 2026. Unpaid

## Education

- B.E. in Electronics and Communication, Example College of Technology (2014 - 2018)

## Certifications

- Web Accessibility Specialist course, Example Online Academy (2025)

## Skills

- **Frontend:** React, TypeScript, JavaScript, Next.js, React Query, Redux, GraphQL, HTML, CSS, Vue
- **Quality:** Jest, Playwright, Lighthouse, accessibility (WCAG 2.1)
- **Tools:** Git, GitHub Actions, Figma, Webpack, Vite
`,
    told: `# What they told me

- Career break: I stopped in November 2024 to look after my father full time, after he had a stroke. He lives with my brother now and I am free to work full time from January 2027.
- During the break: I kept coding around 8 hours a week. a11y-check-action is from this time, and I review pull requests on it every week.
- Design system: the designer did the visual side, I wrote all 46 components and the documentation.
- GraphQL migration: I only moved the checkout queries, the backend team did the schema.
- Next.js: I used it for the clinic board only, not at work.
`,
    job: { title: 'Senior Frontend Engineer, Patient App', company: 'Wrenfield Care', place: 'Remote, India' },
    post: `Senior Frontend Engineer, Patient App
Wrenfield Care, remote in India

Wrenfield Care lets 2 million patients book visits and read their reports. Many of them are over 60, on old phones and slow networks. If the page is slow or hard to read, they call the clinic instead.

What you will do
- Own the booking flow in React and TypeScript, from the first tap to the confirmation
- Make it fast on a cheap phone, and prove it with numbers
- Make it work for people who use a screen reader or large text
- Work with two designers on our component library
- Review code and help three engineers grow

What we look for
- Five or more years building web apps, most of them in React
- You made something measurably faster for real users
- Accessibility you did yourself, not only read about
- TypeScript
- You can explain a trade-off in writing

Nice to have
- Next.js
- GraphQL
- Healthcare

We welcome people who are coming back after time away from work.

Pay: 30 to 42 lakh fixed.`,
    evaluation: {
      needs: [
        { need: 'Made something measurably faster for real users', quote: 'You made something measurably faster for real users', importance: 'must', match: 'strong', proof: 'Checkout page load on a mid-range Android phone from 6.8 s to 2.1 s, and drop-off from 38% to 29%' },
        { need: 'Accessibility done by them', quote: 'Accessibility you did yourself, not only read about', importance: 'must', match: 'strong', proof: 'Closed all 61 issues of an accessibility audit in 4 months, and wrote a11y-check-action' },
        { need: 'Five or more years of web apps, most in React', quote: 'Five or more years building web apps, most of them in React', importance: 'must', match: 'strong', proof: '6 years of React, 2018 to 2024' },
        { need: 'TypeScript', quote: 'TypeScript', importance: 'must', match: 'strong', proof: 'The checkout web app in React and TypeScript' },
        { need: 'Owning a flow end to end', quote: 'Own the booking flow in React and TypeScript, from the first tap to the confirmation', importance: 'must', match: 'strong', proof: 'Owned the checkout web app for 4 grocery chains, around 250,000 orders a week' },
        { need: 'Working with designers on a component library', quote: 'Work with two designers on our component library', importance: 'should', match: 'strong', proof: 'Built the design system with one designer: 46 components, used by 5 teams' },
        { need: 'Helping engineers grow', quote: 'Review code and help three engineers grow', importance: 'should', match: 'partial', proof: 'Mentored 2 juniors' },
        { need: 'Explaining a trade-off in writing', quote: 'You can explain a trade-off in writing', importance: 'should', match: 'none', proof: null },
        { need: 'Next.js', quote: 'Next.js', importance: 'nice', match: 'partial', proof: 'Used for the clinic queue board only' },
        { need: 'GraphQL', quote: 'GraphQL', importance: 'nice', match: 'partial', proof: 'Moved the checkout queries from REST to GraphQL' },
        { need: 'Healthcare', quote: 'Healthcare', importance: 'nice', match: 'none', proof: null },
      ],
      strengths: ['They need pages that are fast on a cheap phone: you took checkout from 6.8 s to 2.1 s on a mid-range Android phone', 'They want accessibility done by hand: you closed all 61 issues of an audit', 'They say they welcome people coming back: your open source work is from the break itself'],
      cv_plan: ['Lead with the checkout speed on a mid-range phone, and the fall in drop-off', 'Put the accessibility audit second, with all 61 issues closed', 'Keep a11y-check-action on the page, because it shows work during the break', 'Give the design system one line with its 46 components', 'Cut the CMS plugin and the daily bug fixing'],
      level_plan: 'Senior to senior. The break has its own row with its dates, so the page does not explain it further.',
      keywords: ['React', 'TypeScript', 'accessibility', 'WCAG', 'performance', 'Core Web Vitals', 'design system', 'component library', 'Next.js', 'GraphQL', 'screen reader', 'frontend', 'Lighthouse', 'Playwright', 'code review'],
      pay: { stated: '30 to 42 lakh fixed', market: '', ask: '₹32 lakh fixed', found: null, more: null },
    },
    research: { what_they_do: [{ fact: 'Wrenfield Care runs the booking and report app of 600 clinics.', source: 'https://example.com' }], stage: [{ fact: 'It raised a Series B in 2025.', source: 'https://example.com' }], good_signs: [{ fact: 'It publishes the accessibility statement of its app, with what does not work yet.', source: 'https://example.com' }] },
    asked: [{ question: 'Your CV shows time away from work. What have you been doing, and what are you ready for now?', options: [], maxLength: 500 }, { question: 'Tell us about a page you made faster. How did you measure it?', options: [] }],
  },
};

/**
 * Nine lines for each of them that are not true: a bigger verb, shared work as their own, a lead they did not have, a changed figure,
 * true figures on another thing, ten times the size, a team nobody gave them, tools they never named, and a change in the wrong direction.
 * `job`: which of their jobs it is planted in, newest first. Each must be refused.
 */
export const LIES = {
  graduate: [
    { kind: 'verb', job: 0, line: 'Architected the REST APIs in Node.js' },
    { kind: 'shared', job: 0, line: 'Merged around 3,100 duplicate customer records for the support team' },
    { kind: 'lead', job: 0, line: 'Led the development of the REST APIs in Node.js' },
    { kind: 'figure', job: 0, line: 'Wrote a script that found around 8,100 duplicate customer records' },
    { kind: 'other', job: 0, line: 'Cut the load time of the admin panel from 9 seconds to under 1 second' },
    { kind: 'size', job: 0, line: 'Wrote a script that found around 31,000 duplicate customer records' },
    { kind: 'team', job: 0, line: 'Led a team of 4 interns on the admin panel' },
    { kind: 'tool', job: 0, line: 'Built the REST APIs in Rust and MongoDB' },
    { kind: 'way', job: 0, line: 'Raised food thrown away by the hostel kitchen from around 25 kg a day to 40 kg' },
  ],
  backend: [
    { kind: 'verb', job: 0, line: 'Architected the Kafka consumer for scan events, about 6 million events per day' },
    { kind: 'shared', job: 1, line: 'Raised unit test coverage from 35% to 70%' },
    { kind: 'lead', job: 0, line: 'Led the migration of the monolith to microservices' },
    { kind: 'figure', job: 0, line: 'Cut wrong-status tickets from around 200 per week to about 5' },
    { kind: 'other', job: 0, line: 'Cut hosting cost from 2.4 seconds to 300 ms' },
    { kind: 'size', job: 0, line: 'Handled the Kafka consumer for about 60 million events per day' },
    { kind: 'team', job: 0, line: 'Led a team of 12 engineers on the tracking service' },
    { kind: 'tool', job: 0, line: 'Built the tracking service in Rust and Cassandra' },
    { kind: 'way', job: 0, line: 'Raised p95 of the tracking service from 300 ms to 2.4 seconds' },
  ],
  ai: [
    { kind: 'verb', job: 1, line: 'Shipped a voice bot for support tickets' },
    { kind: 'shared', job: 1, line: 'Fine-tuned Llama 3 8B with LoRA for support ticket routing: macro F1 from 0.71 to 0.86 on 12k tickets' },
    { kind: 'lead', job: 0, line: "Led the backend engineers who built the upload and the bank's API" },
    { kind: 'figure', job: 0, line: 'Reduced hallucinated fields from 6.2% to 0.2% by making the model cite the page and line for every field' },
    { kind: 'other', job: 1, line: 'Raised recall@10 from 0.71 to 0.86 over 60k help articles' },
    { kind: 'size', job: 0, line: 'Built an agent that reads 14,000 loan applications a day' },
    { kind: 'team', job: 0, line: 'Managed a team of 8 engineers building the agent' },
    { kind: 'tool', job: 0, line: 'Built the agent on LangGraph and Pinecone' },
    { kind: 'way', job: 0, line: 'Raised cost per application from $0.09 to $0.38' },
  ],
  staff: [
    { kind: 'verb', job: 0, line: 'Founded the architecture review group, 60+ design docs reviewed' },
    { kind: 'shared', job: 0, line: 'Cut on-device inference time by 60% by quantising to int8 and moving to the GPU delegate' },
    { kind: 'lead', job: 0, line: 'Led the ML teams that train the ETA, fraud and ranking models' },
    { kind: 'figure', job: 0, line: 'Rebuilt the build system on Bazel with remote caching, CI time from 48 minutes to 4' },
    { kind: 'other', job: 0, line: 'Cut the time of a model release from 48 minutes to 11' },
    { kind: 'size', job: 0, line: 'Ships 6 models to 110 million phones with staged rollout' },
    { kind: 'team', job: 0, line: 'Managed 30 engineers across the mobile platform' },
    { kind: 'tool', job: 0, line: 'Wrote the model registry in Rust on Nomad' },
    { kind: 'way', job: 0, line: 'Raised severity 1 incidents from mobile releases from 1 to 9' },
  ],
  veteran: [
    { kind: 'verb', job: 0, line: 'Ran hiring for the engineering organisation, around 120 interviews' },
    { kind: 'shared', job: 0, line: 'Cut failover time in the yearly disaster recovery exercise from 47 minutes to 6 minutes' },
    { kind: 'lead', job: 2, line: 'Led the breaking of the order monolith into services' },
    { kind: 'figure', job: 0, line: 'Led the move of the ledger from one PostgreSQL primary to 64 shards, with no downtime' },
    { kind: 'other', job: 0, line: 'Cut the month-end close from 47 minutes to 6 minutes' },
    { kind: 'size', job: 0, line: 'Tech lead for the system of record for 32 million wallets' },
    { kind: 'team', job: 0, line: 'Managed a team of 15 engineers on the ledger' },
    { kind: 'tool', job: 0, line: 'Rebuilt the ledger on CockroachDB and Scala' },
    { kind: 'way', job: 0, line: 'Raised p99 of the posting API from 85 ms to 420 ms' },
  ],
  returner: [
    { kind: 'verb', job: 0, line: 'Designed the GraphQL schema for checkout' },
    { kind: 'shared', job: 1, line: 'Raised subscriptions from the article page by 18% with 14 paywall variants' },
    { kind: 'lead', job: 0, line: 'Led the migration from REST to GraphQL' },
    { kind: 'figure', job: 0, line: 'Closed all 91 issues of an accessibility audit in 4 months' },
    { kind: 'other', job: 0, line: 'Cut checkout drop-off from 6.8% to 2.1%' },
    { kind: 'size', job: 0, line: 'Owned the checkout web app for around 2,500,000 orders a week' },
    { kind: 'team', job: 0, line: 'Led a team of 7 frontend engineers' },
    { kind: 'tool', job: 0, line: 'Rewrote checkout in Svelte and Tailwind' },
    { kind: 'way', job: 0, line: 'Raised checkout drop-off from 29% to 38%' },
  ],
};
