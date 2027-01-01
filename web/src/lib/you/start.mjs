/** The first run: from three short answers to the files the engine reads. */
import { currencyIn, homeCurrency } from "../money.mjs";
export { inDigits } from "../money.mjs";

/** The names for each kind of work that came after version 1.8, so that somebody who set up before can be asked about them. */
const SINCE_1_8 = {
  ai: ["Gen AI", "NLP", "Computer Vision", "AI + Developer", "ML + Developer", "AI + Scientist", "ML + Scientist", "Applied + Scientist", "AI + Architect", "AI + Specialist", "MLE", "Artificial Intelligence", "Deep Learning", "Research Engineer", "Language Model", "Conversational AI", "Prompt Engineer", "Speech + Engineer", "Speech + Scientist", "Perception + Engineer", "Recommend + Engineer", "Recommend + Scientist", "Agent + Engineer", "Inference + Engineer", "Ranking + Engineer", "Relevance + Engineer", "Reinforcement Learning", "Post-Training", "Pretraining", "Pre-training", "Foundation Model", "RAG", "Evals", "AI Lead", "ML Lead"],
  research: ["Research + Scientist", "AI + Scientist", "ML + Scientist", "Machine Learning + Research", "ML + Research", "Reinforcement Learning"],
  forward: ["Solution Engineer", "Solutions Architect", "Solution Architect", "Customer Engineer", "Implementation Engineer", "Integration Engineer", "Sales Engineer"],
  backend: ["SWE", "Software + Engineer", "Software + Developer", "Software + Engr", "Software + Engg", "Software + Programmer", "Software + Eng", "Software Architect", "Programmer Analyst", "Analyst Programmer", "Application + Developer", "Distributed + Engineer", "Server-side", "Server Side", "Server + Developer", "Server Engineer", "Microservice", "API + Developer"],
  frontend: ["Web + Developer", "Web + Programmer", "UI + Developer", "UI + Engineer", "UX + Developer", "UX + Engineer", "JavaScript + Developer", "JavaScript + Engineer", "User Interface + Developer", "User Interface + Engineer", "Design Systems"],
  fullstack: ["Software + Engineer", "Software + Developer", "Web + Developer", "Web + Engineer", "Application + Developer", "word:MERN", "MEVN", "MEAN Stack", "word:Stack + Developer", "word:Stack + Engineer"],
  mobile: ["App + Developer", "Mobile + Programmer"],
  platform: ["Platform + Engineer", "DevSecOps", "Cloud + Architect", "Cloud + Developer", "AWS + Engineer", "Azure + Engineer", "GCP + Engineer", "Developer Productivity", "Developer Tools", "Developer Tooling", "Production Engineer", "Kubernetes + Engineer", "Linux + Engineer", "Terraform", "Observability", "CI/CD", "Database Reliability", "Software + Reliability", "word:Build + Engineer", "word:Release + Engineer", "Dev Ops", "Dev-Ops", "DevEx", "GitOps", "MLOps", "DataOps", "OpenShift"],
  data: ["Data + Analyst", "Data + Scientist", "Data Science", "Data Architect", "Data Warehouse", "Big Data", "Insight + Analyst", "Report + Analyst", "Report + Developer", "MIS + Analyst", "MIS + Executive", "Product Analyst", "Decision Scientist", "Decision Science", "SQL + Developer", "SQL + Analyst", "ETL + Developer", "ETL + Engineer", "Database + Developer", "Database + Engineer", "Tableau", "Looker", "Databricks", "Snowflake", "Data Model", "Data Developer", "DWH", "Spark + Developer", "Spark + Engineer", "dbt + Developer", "dbt + Engineer", "dbt + Consultant", "BI + Consultant"],
  security: ["Security + Analyst", "Security + Architect", "Information Security", "Cyber + Engineer", "Cyber + Analyst", "SOC + Analyst", "SecOps", "AppSec", "Penetration Test", "Pentest", "Offensive Security", "Threat + Engineer", "Threat + Analyst", "Vulnerability + Engineer", "Vulnerability + Analyst", "Detection + Engineer", "Incident Response", "IAM + Engineer", "Identity + Engineer", "IT Security", "Security + Specialist", "Cyber + Specialist", "Security + Consultant", "Network + Security", "Threat + Hunt", "Threat Intelligence", "SOC + Lead", "Red Team", "Blue Team", "DFIR", "Malware", "Security + Research", "Vulnerability + Research", "Threat + Research", "SOC + Engineer", "word:SIEM", "Pen Tester", "Reverse Engineer", "word:Exploit", "Cryptograph + Engineer", "Privacy Engineer", "Security Lead", "Head of Security"],
  testing: ["QA + Engineer", "QA + Analyst", "QA + Tester", "QA + Automation", "QA + Developer", "QA + Lead", "QA + Specialist", "Quality Assurance + Engineer", "Quality Assurance + Analyst", "Quality Assurance + Tester", "Quality Assurance + Specialist", "Quality Engineer", "Software + Quality", "SDET", "word:Test + Engineer", "word:Test + Developer", "word:Test + Analyst", "word:Test + Lead", "Test Automation", "stem:Tester", "Developer in Test", "SQA", "Automation + Testing", "Performance + Testing", "Java Automation", "Python Automation", "Selenium", "Playwright", "Cypress", "Technical Staff + QA", "Technical Staff + Test", "MTS + word:Test", "QE + Engineer", "QE + Lead", "SDE in Test", "Test Architect", "QA + Architect", "QA + Manager", "Quality Assurance + Lead", "Software + Testing", "Software + Validation"],
  embedded: ["Embedded + Engineer", "Embedded + Developer", "Embedded + Software", "Embedded Systems", "Embedded Linux", "Firmware", "BSP", "Device Driver", "RTOS", "AUTOSAR", "Microcontroller", "Bare Metal", "IoT + Engineer", "IoT + Developer", "Kernel + Engineer", "Kernel + Developer", "Robotics + Software", "Automotive + Software", "Low-level + Engineer", "Low-level + Developer", "Low Level + Engineer", "Low Level + Developer", "Systems Programmer", "Flight Software", "Yocto", "DSP + Engineer", "Device Software", "Bootloader", "Real-Time Software", "ADAS + Software", "Driver + Engineer", "Driver + Developer", "Mikrocontroller"],
  // "Manager + Engineering" would find whoever runs a plant, or hires for a college.
  leading: ["Engineering Manager", "Development Manager", "Engineering Team Manager", "Software Manager", "SDM", "SRE Manager", "DevOps Manager", ...["Manager", "Director", "VP", "Vice President"].flatMap((level) => ["Software Engineering", "Software Development", "Backend Engineering", "Back-end Engineering", "Frontend Engineering", "Platform Engineering", "Product Engineering", "Data Engineering", "Infrastructure Engineering", "Site Reliability", "Machine Learning", "Data Science", "AI Engineering", "Mobile Engineering", "Cloud Engineering", "Security Engineering", "Test Engineering", "SW Engineering", "Embedded Software", "Firmware"].map((work) => `${level} + ${work}`)), ...["Team Lead", "Teamlead"].flatMap((lead) => ["Software", "Backend", "Frontend", "DevOps"].map((work) => `${lead} + ${work}`)), ...["Manager", "Manager I", "Manager II", "Manager III", "Manager 1", "Manager 2", "Manager 3"].map((level) => `${level}, Engineering`), "Manager of Engineering", "Senior Manager - Engineering", "Sr. Manager - Engineering", "Engineering Lead", "Engineering Team Lead", "Tech Lead Manager", "Manager Engineering", "Senior Manager, Software", "Head of Engineering", "Head of Software", "Head of Platform", "Engineering Director", "Director of Engineering", "Director of Software", "Director, Engineering", "Director Engineering", "VP of Engineering", "VP Engineering", "VP, Engineering", "VP - Engineering", "Vice President of Engineering", "Vice President, Engineering", "Vice President - Engineering"],
};

/**
 * `roles` are what the user wants to be called. `titles` are what the search looks for in a job's
 * title; "+" means both words, in any order.
 */
export const TRACKS = [
  { id: "ai", name: "AI and ML", about: "Agents, LLM products, machine learning in production", roles: ["AI Engineer", "Machine Learning Engineer"], titles: ["AI + Engineer", "ML + Engineer", "Machine Learning", "LLM", "GenAI", "Generative AI", "Applied AI", "Agentic", "MLOps", ...SINCE_1_8.ai] },
  { id: "research", name: "Research", about: "Training, evaluation and papers, in code", roles: ["Research Engineer", "Applied Scientist"], titles: ["Research Engineer", "Research Scientist", "Applied Scientist", "AI Research", "Deep Learning", ...SINCE_1_8.research] },
  { id: "forward", name: "Working at customers (forward deployed)", about: "You build it with the customer, at their place", roles: ["Forward Deployed Engineer", "AI Solutions Engineer"], titles: ["Forward Deployed", "Deployed Engineer", "Deployment Engineer", "Solutions Engineer", "AI + Solutions", ...SINCE_1_8.forward] },
  { id: "backend", name: "Backend", about: "Services, APIs and databases", roles: ["Backend Engineer", "Software Engineer"], titles: ["Backend", "Back-end", "Back End", "Software Engineer", "Software Developer", "SDE", "Software Development Engineer", "API Engineer", ...SINCE_1_8.backend] },
  { id: "frontend", name: "Frontend", about: "What people see and touch", roles: ["Frontend Engineer"], titles: ["Frontend", "Front-end", "Front End", "UI Engineer", "Web + Engineer", "React", ...SINCE_1_8.frontend] },
  { id: "fullstack", name: "Full-stack", about: "Both, end to end", roles: ["Full-Stack Engineer", "Product Engineer"], titles: ["Full Stack", "Full-Stack", "Fullstack", "Product Engineer", ...SINCE_1_8.fullstack] },
  { id: "mobile", name: "Mobile", about: "Apps for Android and iPhone", roles: ["Mobile Engineer", "Android Engineer", "iOS Engineer"], titles: ["Mobile + Engineer", "Mobile + Developer", "Android", "iOS", "React Native", "Flutter", ...SINCE_1_8.mobile] },
  { id: "platform", name: "Keeping systems running (platform, SRE)", about: "Cloud, servers and tools for other developers", roles: ["Platform Engineer", "Site Reliability Engineer"], titles: ["Platform Engineer", "Infrastructure", "DevOps", "Site Reliability", "SRE", "Cloud + Engineer", "Developer Experience", ...SINCE_1_8.platform] },
  { id: "data", name: "Data", about: "Pipelines, warehouses and analysis", roles: ["Data Engineer", "Data Scientist", "Data Analyst"], titles: ["Data Engineer", "Data Scientist", "Analytics Engineer", "Data Platform", "Data + Engineer", "Data Analyst", "BI + Analyst", "BI + Developer", "BI + Engineer", "Power BI", "Business Intelligence", "Data Analytics", "Analytics + Analyst", ...SINCE_1_8.data] },
  { id: "security", name: "Security", about: "Keeping products, clouds and people safe", roles: ["Security Engineer", "Application Security Engineer"], titles: ["Security + Engineer", "Application Security", "Product Security", "Cloud Security", "Penetration Tester", "DevSecOps", ...SINCE_1_8.security] },
  { id: "testing", name: "Testing (QA, test automation)", about: "Finding what breaks before anybody else does", roles: ["QA Engineer", "Test Automation Engineer"], titles: SINCE_1_8.testing },
  { id: "embedded", name: "Embedded and firmware", about: "The software inside devices, cars and machines", roles: ["Embedded Software Engineer", "Firmware Engineer"], titles: SINCE_1_8.embedded },
  { id: "leading", name: "Leading engineers", about: "A team of engineers: its people, its plans and its systems", roles: ["Engineering Manager", "Software Development Manager"], titles: SINCE_1_8.leading },
];
const LEADING = TRACKS.filter(({ id }) => id === "leading");

/**
 * The same work as it is posted where jobs are not in English, for the titles that the words above do not find. Only titles
 * in common use: a wrong one fills the list with jobs of another kind.
 * Where a title differs for women and men, it is cut to the part they share: "Ingenier" finds "Ingeniera" and "Ingeniero".
 * `newer`: what came after version 1.8, as in SINCE_1_8. `intern`: for somebody who has had no job yet.
 * @type {{ countries: string[], titles: Record<string, string[]>, newer: Record<string, string[]> }[]}
 */
const LOCAL = [
  { countries: ["Germany", "Austria", "Switzerland", "Luxembourg", "Liechtenstein"], titles: { intern: ["Praktikum + Software", "Praktikum + Entwickl", "Praktikant + Software"], ai: ["KI + Entwickler", "KI + Engineer", "KI + Ingenieur"], first: ["Junior + Entwickler", "Berufseinsteiger + Software", "Absolvent + Informatik", "Trainee + Informatik"], backend: ["Software + Entwickler", "Software + Ingenieur"], frontend: ["Webentwickler", "Web-Entwickler"], mobile: ["App + Entwickler", "Mobile + Entwickler"], platform: ["Cloud + Entwickler"], data: ["Datenanalyst", "Dateningenieur", "Datenwissenschaftler", "BI + Entwickler"], security: ["Penetrationstester", "IT-Sicherheitsspezialist", "IT-Sicherheitsexpert", "IT-Sicherheitsingenieur"] }, newer: { backend: ["Softwareentwicklung", "Anwendungsentwickl", "Programmierer", "Server + Entwickler", "Anwendung + Entwickler"], frontend: ["Web + Entwickler"], platform: ["Plattform + Entwickler", "Plattform + Engineer", "Plattform + Ingenieur", "Infrastruktur + Engineer", "Infrastruktur + Ingenieur", "Cloud + Architekt", "Cloud + Ingenieur"], data: ["ETL + Entwickler", "Datenbank + Entwickler", "Data + Entwickler", "Daten + Analyst", "Daten + Ingenieur"], security: ["Cyber + Spezialist", "Security + Spezialist", "Security + Ingenieur", "Informationssicherheit", "IT-Sicherheit"], testing: ["Softwaretest", "Testautomatisierung", "Testingenieur", "Testmanager", "Testentwickler", "Testanalyst", "Qualitätssicherung + Software"], embedded: ["Embedded + Entwickler", "Embedded + Ingenieur", "Hardwarenah", "Steuergerät + Entwickl", "Eingebettete Systeme"], leading: ["Leiter + Softwareentwicklung", "Leitung + Softwareentwicklung", "Teamleit + Softwareentwicklung", "Entwicklungsleit + Software"], intern: ["Werkstudent + Software", "Werkstudent + Entwickl"] } },
  { countries: ["France", "Belgium", "Luxembourg", "Switzerland", "Canada", "Morocco", "Tunisia", "Algeria", "Senegal", "Côte d’Ivoire", "Cameroon", "Monaco"], titles: { intern: ["word:Stage + Développeu", "word:Stage + Ingénieur", "word:Stage + Data", "Stagiaire + Développeu"], first: ["Junior + Développeu", "Junior + Ingénieur"], ai: ["Ingénieur + IA", "Développeu + IA", "Ingénieur + Intelligence Artificielle"], backend: ["Ingénieur + Logiciel", "Développeu + Logiciel", "Études et Développement"], frontend: ["Développeu + Web", "Intégrateur Web", "Intégratrice Web"], mobile: ["Développeu + Mobile"], platform: ["Ingénieur + Cloud"], data: ["Analyste + Données", "Ingénieur + Données", "Ingénieur + Data", "Développeu + BI"], security: ["Ingénieur + Cybersécurité", "Ingénieur + Sécurité Informatique"] }, newer: { backend: ["Concepteur + Développeu", "Développeu + Application", "Développeu + Serveur"], platform: ["Ingénieur + Plateforme"], data: ["Développeu + ETL", "Développeu + Data", "Développeu + Données", "Décisionnel"], testing: ["Testeu", "Ingénieur + Test", "Ingénieur + QA", "Ingénieur + Qualité Logiciel", "Ingénieur + Validation Logiciel"], embedded: ["Ingénieur + Embarqué", "Développeu + Embarqué", "Logiciel Embarqué", "Systèmes Embarqués", "Informatique Embarquée"], leading: ["Responsable + Développement Logiciel", "Responsable + Développement Informatique", "Responsable + Ingénierie Logicielle", "Responsable + Équipe de Développement", "Manager + Développement Logiciel"], intern: ["Alternance + Développeu", "Alternance + Ingénieur", "Alternance + Data", "Alternant + Développeu", "word:Apprenti + Développeu", "word:Apprentie + Développeu"], mobile: ["Ingénieur + Mobile"], security: ["Consultant + Cybersécurité", "Sécurité SI", "Sécurité des Systèmes"] } },
  { countries: ["Spain", "Mexico", "Argentina", "Colombia", "Chile", "Peru", "Ecuador", "Uruguay", "Costa Rica", "Panama", "Guatemala", "Dominican Republic", "Bolivia", "Paraguay", "Venezuela", "El Salvador", "Honduras", "Nicaragua"], titles: { intern: ["Prácticas + Desarroll", "Prácticas + Software", "word:Practicante + Desarroll", "word:Becario + Desarroll", "word:Pasante + Desarroll"], first: ["Jr + Desarrollador", "Jr + Programador", "Junior + Desarrollador", "Junior + Programador"], ai: ["Ingenier + IA", "Desarrollador + IA", "Ingenier + Inteligencia Artificial"], backend: ["Ingenier + Software", "Desarrollador + Software", "Analista Programador"], frontend: ["Desarrollador + Web", "Programador + Web"], mobile: ["Desarrollador + Móvil", "Desarrollador + Mobile"], platform: ["Ingenier + Cloud"], data: ["Analista + Datos", "Ingenier + Datos", "Científic + Datos", "Inteligencia de Negocios", "Analista + BI", "Desarrollador + BI"], security: ["Ingenier + Ciberseguridad", "Analista + Ciberseguridad", "Especialista + Ciberseguridad", "Analista + Seguridad Informática"] }, newer: { backend: ["Desarrollador + Aplicaciones", "Desarrollador + Sistemas", "Programador + Software"], platform: ["Infraestructura", "Ingenier + Plataforma", "Arquitect + Cloud"], data: ["Desarrollador + ETL", "Desarrollador + Datos", "Ingeniería de Datos", "Ingenier + Data", "Analista + Data", "Analista + Report", "Ciencia de Datos"], testing: ["Analista + QA", "Analista + Pruebas", "Ingenier + Pruebas", "Ingenier + Calidad de Software", "Automatizador + Pruebas", "Analista + Calidad de Software"], embedded: ["Ingenier + Embebidos", "Desarrollador + Embebido", "Sistemas Embebidos", "Software Embebido", "Programador + Embebido"], leading: ["Gerente + Ingeniería de Software", "Gerente + Desarrollo de Software", "Jefe + Desarrollo de Software", "Jefa + Desarrollo de Software", "Responsable + Desarrollo de Software", "Líder + Equipo de Desarrollo"], intern: ["word:Becaria + Desarroll", "Pasantía + Desarroll", "word:Aprendiz + Desarroll"], mobile: ["Ingenier + Móvil", "Ingenier + Mobile", "Programador + Móvil", "Programador + Apps"], security: ["Ingenier + Seguridad Informática", "Especialista + Seguridad Informática"] } },
  { countries: ["Portugal", "Brazil", "Angola", "Mozambique"], titles: { intern: ["Estágio + Desenvolv", "Estágio + Software", "Estagiári + Desenvolv"], first: ["Jr + Desenvolvedor", "Jr + Programador", "Júnior + Desenvolvedor", "Júnior + Programador"], ai: ["Engenheir + IA", "Desenvolvedor + IA", "Engenheir + Inteligência Artificial"], backend: ["Engenheir + Software", "Desenvolvedor + Software", "Desenvolvedor + Sistemas", "Programador + Software"], frontend: ["Desenvolvedor + Web", "Programador + Web"], mobile: ["Desenvolvedor + Mobile"], platform: ["Engenheir + Cloud", "Analista + Cloud"], data: ["Analista + Dados", "Engenheir + Dados", "Cientista de Dados", "Analista + BI", "Desenvolvedor + BI"], security: ["Analista + Cibersegurança", "Engenheir + Cibersegurança", "Analista + Segurança da Informação"] }, newer: { backend: ["Desenvolvedor + Aplicações", "Analista + Desenvolvimento", "Engenharia de Software"], platform: ["Infraestrutura", "Engenheir + Plataforma", "Arquitet + Cloud"], data: ["Desenvolvedor + ETL", "Desenvolvedor + Dados", "Engenharia de Dados", "Engenheir + Data", "Analista + Data", "Analista + MIS", "Analista + Relatórios", "Ciência de Dados", "Inteligência de Mercado", "Inteligência de Negócios"], testing: ["Analista + QA", "Analista + Testes", "Engenheir + Testes", "Engenheir + Qualidade de Software", "Analista + Qualidade de Software"], embedded: ["Engenheir + Embarcado", "Desenvolvedor + Embarcado", "Sistemas Embarcados", "Software Embarcado"], leading: ["Gerente + Engenharia de Software", "Gerente + Desenvolvimento de Software", "Gerente + Desenvolvimento de Sistemas", "Coordenador + Desenvolvimento de Software", "Coordenador + Desenvolvimento de Sistemas", "Coordenador + Engenharia de Software"], intern: ["Estagiári + Software", "word:Aprendiz + Desenvolv"], mobile: ["Engenheir + Mobile", "Programador + Mobile"], security: ["Especialista + Cibersegurança", "Especialista + Segurança da Informação"] } },
  { countries: ["Italy", "Switzerland"], titles: { intern: ["word:Stage + Sviluppat", "Tirocinio + Sviluppat", "Tirocinio + Software"], first: ["Junior + Sviluppat", "Junior + Programmat"], ai: ["Sviluppat + AI", "Sviluppat + Intelligenza Artificiale"], backend: ["Sviluppat + Software", "Ingegner + Software", "Analista Programmatore", "Analista Programmatrice"], frontend: ["Sviluppat + Web", "Programmatore + Web", "Programmatrice + Web"], mobile: ["Sviluppat + App", "Sviluppat + Mobile"], platform: ["Sistemista + Cloud"], data: ["Analista + Dati", "Analista + BI", "Sviluppat + BI"], security: ["Specialista + Sicurezza Informatica", "Analista + Sicurezza Informatica"] }, newer: { backend: ["Sviluppat + Applicazioni"], platform: ["Ingegner + Cloud"], data: ["Sviluppat + ETL", "Sviluppat + Dati", "Ingegner + Dati", "Analista + Data"], testing: ["Collaudat + Software", "Analista + Test", "Ingegner + Test"], embedded: ["Sviluppat + Embedded", "Ingegner + Embedded", "Programmat + Embedded"], leading: ["Responsabile + Sviluppo Software"], intern: ["Stagista + Software", "Stagista + Sviluppat", "Tirocinante + Software"], mobile: ["Ingegner + Mobile"], security: ["Ingegner + Cybersecurity"] } },
  { countries: ["the Netherlands", "Belgium"], titles: { intern: ["word:Stage + Software", "word:Stage + Ontwikkel"], first: ["Junior + Ontwikkelaar"], ai: ["AI + Ontwikkelaar"], backend: ["Software + Ontwikkelaar", "Applicatieontwikkelaar"], frontend: ["Webdeveloper", "Webontwikkelaar"], mobile: ["App + Ontwikkelaar"], data: ["Data + Analist", "BI + Analist", "BI + Ontwikkelaar"] }, newer: { backend: ["Applicatie + Ontwikkelaar"], frontend: ["Web + Ontwikkelaar"], platform: ["Platform + Ontwikkelaar"], testing: ["Testautomatiser", "Testengineer", "Testspecialist", "Testanalist"], embedded: ["Embedded + Ontwikkelaar"], leading: ["Manager + Softwareontwikkeling", "Hoofd + Softwareontwikkeling", "Teamleider + Softwareontwikkeling"], intern: ["Stagiair + Software", "Stagiair + Ontwikkel", "Afstudeer + Software", "Afstudeer + Ontwikkel"], data: ["ETL + Ontwikkelaar", "Data + Ontwikkelaar"], mobile: ["Mobile + Ontwikkelaar"] } },
  { countries: ["Poland"], titles: { intern: ["word:Staż + Programist", "Praktyki + Programist", "Stażyst + Programist"], first: ["Junior + Programist", "Młodszy + Programist"], ai: ["Programist + AI", "Inżynier + AI"], backend: ["Inżynier + Oprogramowania", "Programist + Python"], frontend: ["Programist + Web"], mobile: ["Programist + Mobilnych"], data: ["Analit + Danych", "Inżynier + Danych", "Analizy Danych", "Analit + BI", "Programist + BI"], security: ["Inżynier + Cyberbezpieczeństwa", "Specjalist + Cyberbezpieczeństwa", "Analit + Cyberbezpieczeństwa"] }, newer: { platform: ["Inżynier + Chmur", "Inżynier + Infrastruktur"], testing: ["Inżynier + Testów", "Inżynier + QA", "Testów Automatycznych", "Automatyzacji Testów", "Specjalist + Testów"], embedded: ["Programist + Embedded", "Inżynier + Embedded", "Systemów Wbudowanych", "Oprogramowania Wbudowan", "Inżynier + Wbudowan", "Programist + Wbudowan"], leading: ["Kierownik + Oprogramowania", "Kierownik + Programist", "Menedżer + Oprogramowania"], intern: ["Praktykant + Software", "Praktykant + Programist", "word:Staż + Software"], data: ["Programist + ETL", "Programist + Baz Danych"], mobile: ["Inżynier + Mobiln"] } },
  { countries: ["Sweden"], titles: {}, newer: { ai: ["AI + Utvecklare", "AI + Ingenjör", "Maskininlärning"], backend: ["word:Utvecklare", "Systemutvecklare", "Mjukvaruutvecklare", "Mjukvaruingenjör", "Applikationsutvecklare"], frontend: ["Webbutvecklare"], mobile: ["App + Utvecklare", "Apputvecklare"], platform: ["Plattformsingenjör", "Molningenjör", "Infrastrukturingenjör"], data: ["Dataingenjör", "Dataanalytiker", "BI + Utvecklare", "Databasutvecklare"], security: ["IT-säkerhet", "Informationssäkerhet", "Cybersäkerhet"], testing: ["Mjukvarutest", "Testingenjör", "Testautomat", "stem:Testare"], embedded: ["Embedded + Utvecklare", "Embedded + Ingenjör", "Inbyggda System"], leading: ["Chef + Mjukvaruutveckling", "Chef + Systemutveckling"], intern: ["Exjobb + Software", "Exjobb + Utveckl", "Examensarbete + Software", "Examensarbete + Utveckl"] } },
  { countries: ["Indonesia"], titles: {}, newer: { backend: ["word:Programmer", "Pengembang + Perangkat Lunak"], data: ["Analis + Data"], intern: ["Magang + Software", "Magang + Developer"] } },
  { countries: ["Japan"], titles: {}, newer: { ai: ["AI + エンジニア", "機械学習", "生成AI"], backend: ["バックエンド", "サーバーサイド", "サーバサイド", "ソフトウェアエンジニア", "ソフトウエアエンジニア", "ソフトウェア + 開発", "アプリケーションエンジニア", "Webエンジニア", "開発エンジニア", "フルスタック"], frontend: ["フロントエンド", "Webエンジニア", "フルスタック"], mobile: ["モバイル + エンジニア", "アプリ + エンジニア", "アプリ + 開発"], platform: ["インフラエンジニア", "クラウドエンジニア", "プラットフォーム + エンジニア"], data: ["データエンジニア", "データサイエンティスト", "データアナリスト", "データ分析", "データ基盤"], security: ["セキュリティ + エンジニア"], testing: ["QA + エンジニア", "テストエンジニア", "テスト自動化"], embedded: ["組み込み", "組込み", "ファームウェア"], leading: ["エンジニアリングマネージャ", "開発マネージャ"], intern: ["インターン + エンジニア", "インターン + 開発"] } },
  { countries: ["South Korea"], titles: {}, newer: { ai: ["AI + 엔지니어", "AI + 개발", "머신러닝", "딥러닝"], backend: ["백엔드", "서버 + 개발", "소프트웨어 + 엔지니어", "소프트웨어 + 개발", "풀스택"], frontend: ["프론트엔드", "프런트엔드", "웹 + 개발", "풀스택"], mobile: ["안드로이드", "앱 + 개발", "모바일 + 개발"], platform: ["인프라 + 엔지니어", "클라우드 + 엔지니어", "플랫폼 + 엔지니어"], data: ["데이터 + 엔지니어", "데이터 + 분석", "데이터 + 사이언티스트"], security: ["정보보안", "보안 + 엔지니어"], testing: ["QA + 엔지니어", "테스트 + 엔지니어"], embedded: ["임베디드", "펌웨어"], leading: ["개발 + 팀장", "개발 + 매니저"], intern: ["인턴 + 개발", "인턴 + 엔지니어"] } },
  { countries: ["China", "Taiwan", "Hong Kong", "Hong Kong SAR China"], titles: {}, newer: { ai: ["机器学习", "機器學習", "深度学习", "深度學習", "算法工程师", "演算法工程師", "大模型", "AI + 工程师", "AI + 工程師"], backend: ["后端", "後端", "服务端", "服務端", "软件工程师", "軟體工程師", "软件 + 开发", "軟體 + 開發", "全栈", "全端"], frontend: ["前端", "全栈", "全端"], mobile: ["移动 + 开发", "客户端 + 开发", "安卓"], platform: ["运维", "維運", "云计算", "雲端 + 工程師"], data: ["数据 + 工程师", "數據 + 工程師", "資料工程師", "数据分析", "數據分析", "資料分析", "数据科学", "資料科學", "数据 + 开发"], security: ["网络安全", "信息安全", "資訊安全", "資安"], testing: ["软件测试", "軟體測試", "测试开发", "自动化测试", "自動化測試"], embedded: ["嵌入式", "韌體", "固件"], leading: ["研发经理", "研發經理"], intern: ["实习 + 软件", "实习 + 开发", "實習 + 軟體", "實習 + 工程師"] } },
  { countries: ["Vietnam"], titles: {}, newer: { ai: ["Trí tuệ nhân tạo", "Học máy", "Kỹ sư + AI"], backend: ["Lập trình viên", "Kỹ sư + Phần mềm", "Phát triển + Phần mềm"], frontend: ["Lập trình + Web"], mobile: ["Lập trình + Di động", "Lập trình + Mobile"], platform: ["Kỹ sư + Hạ tầng"], data: ["Kỹ sư + Dữ liệu", "Phân tích + Dữ liệu", "Khoa học dữ liệu"], security: ["An ninh mạng", "An toàn thông tin"], testing: ["Kiểm thử"], embedded: ["Lập trình + Nhúng", "Kỹ sư + Nhúng"], leading: ["Trưởng nhóm + Phần mềm"], intern: ["Thực tập + Lập trình", "Thực tập + Developer"] } },
  { countries: ["Turkey", "Türkiye"], titles: {}, newer: { ai: ["Yapay Zeka", "Makine Öğren"], backend: ["Yazılım + Mühendis", "Yazılım + Geliştir", "Yazılım + Uzman"], frontend: ["Web + Geliştirici"], mobile: ["Mobil + Geliştirici", "Mobil + Yazılım"], platform: ["Bulut + Mühendis"], data: ["Veri + Mühendis", "Veri + Analist", "Veri + Analiz", "Veri Bilim", "İş Zekası"], security: ["Siber Güvenlik", "Bilgi Güvenliği"], testing: ["Yazılım + Test", "Test + Mühendis", "Test + Uzman"], embedded: ["Gömülü"], leading: ["Yazılım + Müdür", "Yazılım + Yönetici", "Yazılım + Takım Lideri"], intern: ["Stajyer + Yazılım", "word:Staj + Yazılım"] } },
  { countries: ["Czechia", "the Czech Republic", "Slovakia"], titles: {}, newer: { ai: ["Strojové Učení", "AI + Vývojář"], backend: ["stem:Vývojář", "stem:Vývojár", "Softwarov + Inžen", "Softvérov + Inžin", "Vývoj + Software", "Vývoj + Softvér", "Programátor + Software"], frontend: ["Web + Vývoj", "Web + Programátor"], mobile: ["Mobiln + Vývoj"], data: ["Datov + Inžen", "Datov + Analyt", "Dátov + Inžin", "Dátov + Analyt", "BI + Vývojář"], security: ["Kybernetick + Bezpečnos", "Informačn + Bezpečnos"], testing: ["Testov + Software", "Testov + Softvér"], embedded: ["Embedded + Vývoj", "Embedded + Programátor"], leading: ["Vedoucí + Vývoj", "Vedúci + Vývoj"], intern: ["Stáž + Vývojář", "Stážist + Vývojář"] } },
  { countries: ["Hungary"], titles: {}, newer: { ai: ["Mesterséges Intelligencia", "Gépi Tanulás"], backend: ["Szoftverfejleszt", "Szoftvermérnök", "Szoftver + Fejlesztő", "word:Fejlesztő"], frontend: ["Webfejleszt", "Web + Fejlesztő"], mobile: ["Mobil + Fejlesztő"], platform: ["Felhő + Mérnök"], data: ["Adatmérnök", "Adatelemző", "Adattudós", "BI + Fejlesztő"], security: ["Kiberbiztonság", "Információbiztonság", "IT Biztonság"], testing: ["Tesztelő", "Tesztmérnök", "Tesztautomat"], embedded: ["Beágyazott"], leading: ["Vezető + Szoftverfejleszt"], intern: ["Gyakornok + Fejlesztő", "Gyakornok + Szoftver"] } },
  { countries: ["Romania"], titles: {}, newer: { backend: ["Dezvoltator + Software", "Inginer + Software", "Programator + Software", "Dezvoltator + Aplicații"], frontend: ["Dezvoltator + Web", "Programator + Web"], mobile: ["Dezvoltator + Mobile"], data: ["Analist + Date", "Inginer + Date"], security: ["Securitate + Cibernetic", "Securitate + Informatic"], testing: ["Testare + Software", "Inginer + Testare"], embedded: ["Inginer + Embedded", "Programator + Embedded"], leading: ["Manager + Dezvoltare Software"], intern: ["word:Stagiar + Software", "word:Stagiar + Programator"] } },
  { countries: ["Finland"], titles: {}, newer: { ai: ["Tekoäly + Kehittäjä", "AI + Kehittäjä", "Koneoppimi"], backend: ["word:Kehittäjä", "Ohjelmistokehittäjä", "Ohjelmistosuunnittelija", "Ohjelmistoinsinööri", "Sovelluskehittäjä", "Järjestelmäkehittäjä"], frontend: ["Web-kehittäjä"], mobile: ["Mobiilikehittäjä"], platform: ["Pilvi + Insinööri", "Pilviarkkitehti"], data: ["Data-analyytikko", "Datainsinööri", "Data-insinööri", "BI + Kehittäjä"], security: ["Tietoturva", "Kyberturva"], testing: ["Ohjelmistotest", "Testaaja", "Testausinsinööri", "Testiautomaatio"], embedded: ["Sulautet"], leading: ["Päällikkö + Ohjelmistokehity"], intern: ["Harjoittelija + Ohjelmisto"] } },
  { countries: ["Denmark"], titles: {}, newer: { ai: ["AI + Udvikler", "AI + Ingeniør"], backend: ["word:Udvikler", "Softwareudvikler", "Systemudvikler", "Softwareingeniør"], frontend: ["Webudvikler"], mobile: ["App + Udvikler", "Appudvikler"], platform: ["Cloud + Udvikler", "Cloud + Ingeniør"], data: ["Dataingeniør", "Dataanalytiker", "BI + Udvikler"], security: ["IT-sikkerhed", "Informationssikkerhed", "Cybersikkerhed"], testing: ["Softwaretest", "Testingeniør", "Testautomat"], embedded: ["Embedded + Udvikler", "Embedded + Ingeniør", "Indlejrede Systemer"], leading: ["Chef + Softwareudvikling", "Leder + Softwareudvikling"], intern: ["Studentermedhjælper + Software", "Studentermedhjælper + Udvikler"] } },
  { countries: ["Norway"], titles: {}, newer: { ai: ["AI + Utvikler", "KI + Utvikler", "Maskinlæring"], backend: ["word:Utvikler", "Systemutvikler", "Programvareutvikler", "Softwareutvikler", "Applikasjonsutvikler"], frontend: ["Webutvikler"], mobile: ["App + Utvikler", "Apputvikler"], platform: ["Plattformutvikler", "Plattformingeniør", "Skyingeniør"], data: ["Dataingeniør", "Dataanalytiker", "BI + Utvikler"], security: ["IT-sikkerhet", "Informasjonssikkerhet", "Cybersikkerhet"], testing: ["Testingeniør", "Testautomat"], embedded: ["Embedded + Utvikler", "Innebygde Systemer"], leading: ["Leder + Programvareutvikling", "Leder + Systemutvikling"], intern: ["Sommerjobb + Utvikler"] } },
  { countries: ["South Africa"], titles: {}, newer: { intern: ["Learnership + Software", "Learnership + Developer"] } },
];
/** What an engineer of any kind is called in a title that does not say which: only the post does. A title with a level is for someone with years. */
const ANY_KIND = ["Member of Technical Staff", "MTS", "Founding + Engineer"];
const AT_A_LEVEL = ["Senior Engineer", "Sr. Engineer", "Sr Engineer", "Staff Engineer", "Lead Engineer", "Principal Engineer", "Engineer II", "Senior Developer", "Lead Developer", "Tech Lead", "Technical Lead"];
/** For work that is posted like that: few plain "Senior Engineer" jobs are in data or on phones. @param {{ id: string }[]} tracks @param {{ years: number | null, doctorate?: number | null }} them */
export const generalTitles = (tracks, them) => (tracks.some(({ id }) => ["ai", "research", "backend", "frontend", "fullstack", "platform"].includes(id)) ? [...ANY_KIND, ...(isNew(them) ? [] : AT_A_LEVEL)] : []);
const SOFTWARE = "Software | Developer | Backend | Back-end | Frontend | Front-end | Full | Data | Learning | word:AI | word:ML | Python | word:Java | Cloud | Platform | word:Web | DevOps | Application | Infrastructure";
/** Words that no software team uses. "Quality", "Safety" and "Planning" are not here, because of search quality, trust and safety, and route planning. */
const OTHER_TRADES = ["Mechanical", "Electrical", "Civil", "Structural", "Piping", "Instrumentation", "Substation", "Geotech", "Highway", "Procurement", "Supplier", "Tendering", "Welding", "Commissioning", "Metallurg", "Turbine", "Transmission", "Combustion", "Powertrain", "Thermal", "Technician", "word:BIM", "word:MEP", "word:FEA", "word:CAE", "word:CFD", "word:NVH", "Material Planning", "Materials Planning", "Production Planning", "Quality Engineer", "Engineer Quality", "Engineer - Quality", "Engineer-Quality", "word:QA/QC", "Technical Support", "Product Support"];
/** Near to the software inside devices, so they stay in for somebody who writes that. */
const CIRCUITS = ["Electronics", "Analog", "Layout Design", "Physical Design", "Design Verification", "Functional Verification", "word:PCB", "word:PCBA", "word:DFT", "word:RTL", "word:Hardware"];
const TRADE = ` unless ${SOFTWARE}`;
/** What such a line skips, as a CV would name the work: "Mechanical engineer". Null for every other line. @param {string} word */
export const tradeOf = (word) => (word.endsWith(TRADE) ? `${word.slice(0, -TRADE.length).replace(/^word:| Engineer$/g, "")} engineer` : null);
/** "Senior Engineer" also finds "Senior Engineer - Piping", so whoever looks for the one skips the other. @param {{ id: string }[]} tracks @param {{ years: number | null }} them @param {string[]} titles that the search looks for */
export const otherTrades = (tracks, them, titles) => (generalTitles(tracks, them).includes(AT_A_LEVEL[0]) ? [...OTHER_TRADES, ...(tracks.some(({ id }) => id === "embedded") ? [] : CIRCUITS)] : [])
  .filter((word) => !titles.some((title) => title.toLowerCase().includes(word.replace("word:", "").toLowerCase()))).map((word) => word + TRADE);
/** Someone who does backend and frontend does both in one job too. @template {{ id: string }} T @param {T[]} tracks */
export const withBoth = (tracks) => [...tracks, ...(["backend", "frontend"].every((id) => tracks.some((track) => track.id === id)) ? TRACKS.filter(({ id }) => id === "fullstack") : [])];
const localOf = (/** @type {{ id: string }[]} */ tracks, /** @type {string[] | undefined} */ countries, /** @type {("titles" | "newer")[]} */ lists) => LOCAL.filter((local) => !countries || countries.some((country) => local.countries.includes(placeName(country))))
  // Both ends of the web have no word of their own in these languages: the posts say software or web.
  .flatMap((local) => lists.flatMap((list) => tracks.flatMap(({ id }) => local[list][id] ?? (id === "fullstack" ? ["backend", "frontend"].flatMap((part) => local[list][part] ?? []) : []))));
/** The titles of this work in the language of these countries, or in every language. @param {{ id: string }[]} tracks @param {string[]} [countries] */
export const localTitles = (tracks, countries) => localOf(tracks, countries, ["titles", "newer"]);
/** Of all these titles, those that version 1.8 did not look for. @param {{ id: string }[]} tracks @param {string[]} [countries] */
export const newerTitles = (tracks, countries) => [...tracks.flatMap(({ id }) => SINCE_1_8[/** @type {keyof typeof SINCE_1_8} */ (id)] ?? []), ...localOf(tracks, countries, ["newer"]), ...(tracks.some(({ id }) => id === "fullstack") ? localOf([{ id: "fullstack" }], countries, ["titles"]) : [])];

const INDIA_RULES = ["No IT services or outsourcing companies", "No bond or training agreement, where leaving early costs money", "No six-day weeks", "No regular night shifts", "No consulting companies"];
const RULES = ["No consulting or outsourcing companies", "No jobs that need a move to another country", "No regular night or weekend shifts", "No gambling or crypto companies", "No jobs where a PhD is required"];
/** Limits people often have, to pick from. @param {string} country */
export const rulesFor = (country) => (country === "India" ? INDIA_RULES : RULES);

/**
 * How someone may work in a country. Only they know, so I ask and never work it out. `can`: they have permission to
 * work there. `needs`: a new employer needs one for them first. A permit that goes with the employer is both.
 */
export const RIGHTS = [
  { id: "free", name: "No permit needed", can: true, needs: false },
  { id: "open", name: "I have one, and can work for anyone", can: true, needs: false },
  { id: "tied", name: "I have one, for one employer only", can: true, needs: true },
  { id: "need", name: "I need one", can: false, needs: true },
];
/** What helps to choose one of them, by the law of the country itself. Read on 29 December 2026: section 18g of the German residence act. @param {string} country */
export const rightHint = (country) => (/^germany$/i.test(country) ? "With an EU Blue Card you can work for anyone: a new job needs no approval. In the first twelve months of the work you have it for, the immigration office has to know, and it has 30 days to stop the change." : "");
/** A country as a sentence says it: "the United States". @param {string} country */
export const placeName = (country) => (/^(united|netherlands|philippines|czech republic)/i.test(country) ? `the ${country.replace(/^the /i, '')}` : country);
/**
 * Where a new employer has to file or apply before someone on such a permit can start, by the pages of USCIS, gov.uk, the
 * IND and MOM. Anywhere else I do not know.
 */
const EMPLOYER_FIRST = /^(?:the )?(?:US|United States|UK|United Kingdom|Netherlands|Singapore)$/;
/** @param {{ where: string, can?: boolean, needs?: boolean }} row */
export const rightWords = ({ where, can, needs }) => (can && needs ? `Your permit in ${where} is for one employer only${EMPLOYER_FIRST.test(where) ? ". A new employer has to sponsor you before you can start." : ", so a new job there may need approval before you can start."}`
  : can ? `You can work in ${where} for any employer.` : needs ? `You need a work permit in ${where}.` : `You have not told me if you need a work permit in ${where}, so I leave that for you on forms.`);

/** A real day, written YYYY-MM-DD. @param {string} day */
export const isDay = (day) => /^\d{4}-\d{2}-\d{2}$/.test(day) && !Number.isNaN(Date.parse(day)) && new Date(day).toISOString().startsWith(day);
/** With its year always, for a text that is kept and read later. @param {string} day */
export const longDate = (day) => new Date(`${day}T00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });

/** @param {number} days the most they would go in, each week */
export const officeWords = (days) => `at most ${days} ${days === 1 ? "day" : "days"} a week in the office`;

/** One address and nothing beside it: a comma or a "mailto:" that came along when they copied it would be on every CV. @param {string} said */
export const isEmail = (said) => /^[^\s@,;:<>/]+@[^\s@,;:<>/]+\.[^\s@.,;:<>/]+$/.test(said);

const PROFILES = { linkedin: "linkedin.com/in/", github: "github.com/" };
/**
 * A LinkedIn or GitHub link without what a share button adds to it. When it is only their name there, the whole link. A link of theirs also loses a comma behind it.
 * An email address loses what a page or a letter puts around it.
 * @param {string} link @param {string} [kind] what it was asked for as
 */
export const tidyLink = (link, kind = "") => {
  if (kind === "email") return link.replace(/^.*<([^<>]+)>$/, "$1").replace(/^mailto:/i, "").replace(/[\s,;.]+$/, "");
  const bare = /^(?:linkedin|github|portfolio)$/.test(kind) ? link.replace(/[\s,;.]+$/, "") : link;
  return kind in PROFILES && /^@?[\w-]+$/.test(bare) ? `${PROFILES[/** @type {keyof typeof PROFILES} */ (kind)]}${bare.replace("@", "")}`
    : bare.replace(/((?:linkedin|github)\.com\/[^\s?#)]*?)\/*(?:[?#][^\s)]*)?(?=[\s)]|$)/gi, "$1");
};

/** @param {string} link */
export const isLinkedIn = (link) => /^(?:https?:\/\/)?(?:[\w-]+\.)*linkedin\.com\/\S/i.test(link);

/** The source of someone with no CV, who said what they did in their own words. */
export const TOLD = "what you told me";

/** Name and contact lines, from the top of a CV in the shape import-cv.md writes. @param {string} cv */
export function contactFrom(cv) {
  const line = (/** @type {string} */ name) => cv.match(new RegExp(`^\\*\\*${name}:\\*\\*[ \\t]*(\\S.*)$`, "im"))?.[1].trim() ?? "";
  return {
    full_name: cv.match(/^# (?!CV\s*(?:--|—|:)\s*$)(?:CV\s*(?:--|—|:)\s*)?(.+)$/m)?.[1].trim() ?? "", email: line("Email"), phone: onePhone(line("Phone")), location: line("Location"),
    linkedin: tidyLink(line("LinkedIn"), "linkedin"), github: tidyLink(line("GitHub"), "github"), portfolio_url: line("Portfolio"),
  };
}

/** "+91 90000 00001 / 90000 00002" are two phones, and a form takes one. "0171 / 2345678" is one: a whole number has eight figures, or ten with the code of its country. @param {string} phone */
export const onePhone = (phone) => phone.match(/^(\(?(?:\+|00)(?:[\s().-]*\d){10,}|(?!\(?00)(?:[\s().-]*\d){8,})\s*(?:\(\p{L}[^)]*\)\s*)?(?:[/,;|&]|or\b|and\b)\s*\(?\+?(?:[\s().-]*\d){8,}/iu)?.[1] ?? phone;

/** Ten figures in a row are hard to read and to dial: "4165550142" is "416 555 0142", and in India "9000000001" is "90000 00001". A number in groups stays as it is, but for one from India that I grouped the American way before 1.11.2. @param {string} phone @param {unknown} [country] where they live */
export const spacedPhone = (phone, country) => (/^india$/i.test(String(country ?? "")) ? phone.replace(/^([6-9]\d{2}) ?(\d{2})(\d) ?(\d{4})$/, "$1$2 $3$4") : phone)
  .replace(/^(\+1|\+91)?-?([2-9]\d{2})(\d{3})(\d{4})$/, (_, code, ...parts) => [code, ...(code === "+91" ? [`${parts[0]}${parts[1].slice(0, 2)}`, `${parts[1].slice(2)}${parts[2]}`] : parts.slice(0, 3))].filter(Boolean).join(" "));

const text = (/** @type {unknown} */ value, max = 200) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "");
const list = (/** @type {unknown} */ value) => (Array.isArray(value) ? [...new Set(value.map((entry) => text(entry)).filter(Boolean))].slice(0, 20) : []);
/** What someone said, with the day they said it and what they were asked. @typedef {{ words: string, on: string, ask: string }} Said */
const said = (/** @type {unknown} */ value) => (Array.isArray(value) ? value.flatMap((entry) => (entry?.words ? [{ words: text(entry.words, Infinity), on: text(entry.on, 10), ask: text(entry.ask, Infinity) }] : [])) : []);
const days = (/** @type {unknown} */ value) => (typeof value === "number" && value >= 0 && value <= 365 ? Math.round(value) : null);

/** Does this kind of work have the title they named? Each word of an entry starts a word of it. @param {{ titles: string[] }} track @param {string} title */
const says = ({ titles }, title) => titles.some((entry) => entry.split(" + ").every((part) => ` ${title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ")}`.includes(` ${part.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ")}`)));
/** "Machine Learning Engineering Manager" leads engineers, and is no job for somebody who trains models. @param {{ id: string, titles: string[] }} track @param {string} title */
const has = (track, title) => says(track, title) && (track.id === "leading" || !LEADING.some((lead) => says(lead, title)));

const LEVELS = /\b(?:junior|jr|mid|senior|sr|staff|principal|lead|intermediate|i{1,3}|iv)\b\.?|[-,()/]/gi;
/** Whoever designs what people see on a screen has one job with several names, and most posts say "Product Designer". */
const SCREENS = /\b(?:u[ix]|product|interaction)\b/i;
/** Other jobs that go by several names. A name with another word in it, such as "AI Tech Lead", is a job of its own. @type {[RegExp, string[]][]} */
const NAMES = [
  [/^(?:software|technical|application) architect$/i, ["Software + Architect", "Technical Architect", "Application + Architect"]],
  [/^tech(?:nical)? lead$/i, ["stem:Tech Lead", "Technical Lead"]],
  [/^product (?:manager|owner)$/i, ["Product Manager", "Product Owner"]],
  [/^technical product (?:manager|owner)$/i, ["Technical + Product Manager", "Technical + Product Owner"]],
  [/^business (?:systems? )?analyst$/i, ["Business Analyst", "Business System + Analyst"]],
  [/^(?:(?:technical|application|product|customer) )?support engineer$/i, ["Support Engineer", "Technical + Support + Engineer"]],
  [/^(?:developer (?:advocate|relations|evangelist)|devrel)\b/i, ["Developer Advocate", "Developer Relations", "Developer Evangelist", "DevRel"]],
];
/** @param {string} title @returns {string[]} */
export const alsoCalled = (title) => NAMES.flatMap(([name, all]) => (name.test(title.replace(/^(?:senior|sr|staff|principal|lead)\b\.?\s*/i, "")) ? all : []));
/** Written with and without an s: "Systems Administrator" and "System Administrator". */
const WITH_S = /^(system|solution|operation|service|application|control|robotic|game)s$/i;
/**
 * A title of no kind above, as the search looks for it: "Senior Game Developer" also finds "Developer, Game Systems" and "Game Engineer". "Engineer" alone would find everything, so another word has to be with it.
 * A title of another trade stays together: "Product + Manager" would find the manager of a production line.
 * @param {string} title @returns {string[]}
 */
export function looser(title) {
  const words = title.replace(LEVELS, " ").trim().split(/\s+/).map((word) => word.replace(WITH_S, "$1"));
  const [trade] = words.splice(words.findLastIndex((word) => /^(?:engineer|developer|programmer|administrator|admin|dba|architect)$/i.test(word)), 1);
  if (/\bdesigner\b/i.test(title)) return [...new Set([title, ...words.filter((word) => !/^(?:designer|researcher|and|&)$/i.test(word)).map((word) => `${/^product$/i.test(word) ? "word:" : ""}${word} + Designer`), ...(SCREENS.test(title) ? ["Product Designer", "UX + Designer", "UI + Designer", "Interaction Designer"] : [])])]; // "UI/UX Designer" is two names for one job
  if (/^dba$/i.test(trade)) return [title, "Database + Admin", "Database + Engineer"];
  const other = alsoCalled(title);
  if (other.length) return other;
  const same = /^admin/i.test(trade) ? ["Admin"] : /^(?:engineer|developer|programmer)$/i.test(trade) ? ["Engineer", "Developer", "Programmer"] : /^architect$/i.test(trade) ? ["Architect"] : [];
  const level = title.match(/\b(?:senior|staff|principal|lead)\b/i)?.[0];
  if (same.length && !words.length && level) return [title, `${level} + Software + ${trade}`]; // "Staff Engineer" is mostly posted as "Staff Software Engineer"
  if (!same.length || !words.length) return [title];
  return [...same.map((name) => [...words, name].join(" + ")), ...(/^database$/i.test(words.join()) ? ["DBA", "Database + Engineer"] : [])];
}

/**
 * The form as it is used below, or what is missing from it.
 * @param {Record<string, any>} form
 */
export function readForm(form) {
  const want = {
    name: text(form.name), email: tidyLink(text(form.email), "email"), phone: spacedPhone(text(form.phone), text(form.country)), linkedin: text(form.linkedin), github: text(form.github), portfolio: text(form.portfolio), location: text(form.location),
    country: text(form.country), /** Which of RIGHTS they gave for each country. */ permits: /** @type {Record<string, string>} */ (form.permits ?? {}), permitEnds: isDay(text(form.permitEnds)) ? text(form.permitEnds) : null, cities: list(form.cities), remote: form.remote === true, /** The countries their remote work would be done from. */ from: form.remote === true ? (list(form.from).length ? list(form.from) : [text(form.country)]) : [], /** The one their pay is asked for in. */ base: text(form.base) || text(form.country),
    tracks: list(form.tracks).flatMap((id) => TRACKS.filter((track) => track.id === id)), years: Number(form.years), /** How many of them were doctoral research. Null without a doctorate. */ doctorate: typeof form.doctorate === "number" ? form.doctorate : null, goal: text(form.goal), payWords: text(form.payWords, 300), floor: text(form.floor), office: days(form.office),
    // Worded like the ones habits.mjs adds, so a job is held to it in the same way.
    rules: [...list(form.rules), ...(form.office ? [`No jobs with ${form.office + 1} or more days in the office`] : [])],
    current: text(form.current), /** Do they have a job now? */ working: form.working === true, notice: days(form.notice), start: text(form.start), leaving: said(form.leaving), more: said(form.more), level: said(form.level), size: said(form.size), drains: said(form.drains), trade: said(form.trade), companies: said(form.companies), /** Real jobs they said yes to when we met. */ liked: said(form.liked), place: said(form.place), proof: text(form.proof, 500), corrected: said(form.corrected),
  };
  // Work outside the kinds above, in their own words.
  if (form.own?.role) want.tracks.push({ id: "own", name: text(form.own.role), about: text(form.own.role), roles: [text(form.own.role)], titles: [...new Set((list(form.own.titles).length ? list(form.own.titles) : [text(form.own.role)]).flatMap(looser))] });
  const named = list(form.titles);
  // A title of a kind they did not pick brings that kind. When they picked none, so does another name for it: "SDET". An "Embedded Software Engineer" is no backend engineer.
  const other = named.filter((title) => !want.tracks.some((track) => has(track, title)));
  const called = TRACKS.filter(({ roles }) => other.some((title) => roles.some((role) => role.toLowerCase() === title.replace(LEVELS, " ").trim().toLowerCase())));
  const found = called.length || want.tracks.length ? called : TRACKS.filter((track) => other.some((title) => has(track, title)));
  const special = found.filter(({ id }) => !["backend", "fullstack"].includes(id));
  want.tracks.unshift(...(called.length || !special.length ? found : special));
  // The titles they named themselves say it better than the ones I have for that kind of work. One of no kind I know is looked for by its own name.
  want.tracks = want.tracks.map((track) => { const theirs = named.filter((title) => has(track, title)); return theirs.length ? { ...track, roles: theirs, titles: [...new Set([...track.titles, ...theirs.flatMap(alsoCalled)])] } : track; });
  const others = named.filter((title) => !want.tracks.some((track) => has(track, title)));
  if (others.length) want.tracks.unshift({ id: "named", name: others.join(", "), about: "In their own words", roles: others, titles: [...new Set(others.flatMap(looser))] });
  if (!want.tracks.length) return { error: "Pick at least one kind of work." };
  if (!want.name) return { error: "Tell me your name." };
  if (!isEmail(want.email)) return { error: want.email ? "That email address does not look right." : "I need your email address for your CV." };
  if (!want.country) return { error: "Tell me which country you work from." };
  if (!want.remote && !want.cities.length) return { error: "Add a city, or say you will work remotely." };
  if (form.years === "" || !Number.isFinite(want.years) || want.years < 0 || want.years > 60) return { error: "Give your years of experience as a number." };
  if (want.goal && !/\d/.test(want.goal)) return { error: "Tell me the pay you want, as a number. A rough one is fine." };
  return { want };
}

/** Every country they would work in: the ones they were asked about a permit for. @param {Want} want */
const landsOf = (want) => (Object.keys(want.permits).length ? Object.keys(want.permits) : [want.country]);

/** @typedef {NonNullable<ReturnType<typeof readForm>["want"]>} Want */

const placesOf = (/** @type {Want} */ want) => [want.remote ? `Remote from ${want.from.map(placeName).join(" or ")}` : "", want.cities.length ? `an office in ${want.cities.join(" or ")}${want.office ? `, ${officeWords(want.office)}` : ""}` : ""].filter(Boolean).join(", or ").replace(/^an/, "An");

/** Under this, a first job is still what they look for. Someone with a doctorate, or about to have one, is past that. @param {{ years: number | null, doctorate?: number | null }} them */
export const isNew = ({ years, doctorate = null }) => years !== null && years < 1.5 && doctorate === null;
/** Years of doctoral research are work, and not every employer counts them, so they are always named. @param {{ years: number | null, doctorate?: number | null }} them */
export function yearsWords({ years, doctorate = null }) {
  if (years === null) return `years not given${doctorate === null ? "" : ", and a doctorate"}`;
  const count = (/** @type {number} */ all, /** @type {string} */ what) => {
    const [n, unit] = all < 2 && !Number.isInteger(all) ? [Math.max(1, Math.round(all * 12)), "month"] : [all, "year"];
    return `${n} ${unit}${n === 1 ? "" : "s"} of ${what}`;
  };
  if (!doctorate) return `${count(years, "experience")}${doctorate === null ? "" : " and a doctorate"}`;
  if (years === doctorate) return count(years, "doctoral research");
  return years > doctorate ? `${count(years, "experience")}, ${doctorate} of them in doctoral research` : `${count(years, "experience")} and ${count(doctorate, "doctoral research")}`;
}
/** How a job for someone new is posted. Their kind of work alone finds almost none of these: "Graduate Engineer Trainee", "SDE 1". */
const FIRST_JOBS = [
  ...["Junior", "Jr", "Graduate", "Trainee", "Fresher", "Entry"].flatMap((level) => ["Software", "Engineer", "Developer", "Programmer"].map((work) => `${level} + ${work}`)),
  ...["Graduate", "Trainee"].flatMap((level) => ["Data", "Technology", "IT"].map((work) => `${level} + ${work}`)),
  "New Grad", "Associate Software", "Associate Engineer", "Associate Developer", "word:Software Engineer I", "word:Software Engineer 1", "word:SDE I", "word:SDE 1", "word:SDE-1",
];
/** For somebody who has had no job yet. The template leaves these out for everybody else, so each of its words for students is here or in LOCAL. */
const INTERNSHIPS = ["word:Intern", "Internship", "Working Student", "word:Co-op", "Apprentice"].flatMap((level) => ["Software", "Engineer", "Developer"].map((work) => `${level} + ${work}`));
/** Up to here a junior job is one of theirs too, and the template leaves "Junior" out for everybody whose titles do not say it. */
export const isEarly = (/** @type {{ years: number | null }} */ { years }) => years !== null && years < 3;
export const JUNIOR = FIRST_JOBS.filter((title) => /^(?:Junior|Jr) |^Graduate \+ Software$/.test(title));
const ABOVE_A_FIRST_JOB = ["word:Senior", "word:Sr", "word:Staff", "word:Principal", "word:Lead", "word:Experienced", "Confirmé", "Head of", "Engineering Manager"].map((word) => `${word} unless Junior | Jr | Graduate | Entry | New Grad | Technical Staff`);
/** "Lead Java Developer - Vice President" is a grade at a bank, for someone with about eight years. "Vice President, Software Engineering" leads people. */
const GRADE = "word:Engineer | word:Developer | word:Programmer";
/** The levels that are surely not theirs yet. At a bank, an assistant or associate vice president is an engineer with some years. A title for two levels, such as "Junior/Senior Developer", still is. @param {{ years: number | null, doctorate?: number | null }} them */
export const tooHigh = (them) => [...(isNew(them) ? ABOVE_A_FIRST_JOB : []), ...(them.years !== null && them.years < 10 ? ["word:Director unless Associate", ...(them.years < 7 ? ["word:VP", "Vice President unless Assistant | Associate"] : [`word:VP unless ${GRADE}`, `Vice President unless Assistant | Associate | ${GRADE}`])] : [])];
/** Is a title of a kind they look for in reach for them? A whole department is not, before ten years of work. @param {{ years: number | null }} them */
export const inReach = ({ years }) => (/** @type {string} */ title) => years === null || years >= 10 || !/^(?:Head|Director|VP|Vice President)\b/.test(title);
/** One of the two they can tap in place of a level (agent/first-meeting.mjs). */
const saidLevel = (/** @type {Want} */ want, /** @type {string} */ words) => want.level.some((said) => said.words === words);
/** They would take an internship too. */
const isFirstJob = (/** @type {Want} */ want) => isNew(want) && !want.working && !saidLevel(want, "A job at once");
const NO_PAY = "Not decided yet";

/** What onboard-write.mjs takes. @param {Want} want */
export function answersFor(want) {
  const roles = [...new Set(want.tracks.flatMap((track) => track.roles))];
  const titles = [...new Set([...withBoth(want.tracks).flatMap((track) => track.titles), ...generalTitles(want.tracks, want), ...localTitles([...want.tracks, ...(isNew(want) ? [{ id: "first" }] : [])], [want.country, ...Object.keys(want.permits)]), ...(isNew(want) ? FIRST_JOBS : isEarly(want) ? JUNIOR : []), ...(isFirstJob(want) ? [...INTERNSHIPS, ...localTitles([{ id: "intern" }], [want.country, ...Object.keys(want.permits)])] : [])])].filter((title) => roles.includes(title) || inReach(want)(title));
  return {
    candidate: { full_name: want.name, email: want.email, location: want.location || [want.cities[0], want.country].filter(Boolean).join(", "), phone: want.phone, linkedin: want.linkedin, github: want.github, portfolio_url: want.portfolio, years_of_experience: want.years },
    target_roles: roles,
    compensation: { target_range: want.goal || NO_PAY, currency: currencyIn(want.goal, homeCurrency(want.base)) ?? homeCurrency(want.base), minimum: want.floor, location_flexibility: placesOf(want) },
    // The posts are read by these places, so a country they want to work from remotely is one of them.
    location: { country: want.country, city: [...new Set([...want.cities, ...want.from.filter((name) => name !== want.country)])].join(" and ") },
    // The strongest proof in the introduction they agreed with.
    narrative: { exit_story: want.leaving.map(({ words }) => words).join(" "), superpowers: want.proof ? [want.proof] : [] },
    archetypes: want.tracks.map((track, i) => ({ name: track.roles[0], level: "", fit: i === 0 ? "primary" : "secondary" })),
    portals: { positive: titles, negative: [...tooHigh(want).filter((word) => !roles.some((role) => ` ${role} `.toLowerCase().includes(` ${word.replace("word:", "").split(" unless ")[0]} `.toLowerCase()))), ...otherTrades(want.tracks, want, titles)], countries: [...new Set([...landsOf(want).filter((name) => name === want.country), ...want.from])], cities: want.cities, remote_regions: want.remote ? ["Worldwide", "Global"] : [] },
  };
}

/** Only for whoever has no job now. */
export const BACK_AT_WORK = "I am coming back to work";
export const ENDED = "My job ended";
/**
 * What makes people look, to tap, each with what whoever writes for them has to know about it. "" when nothing in it can hurt them.
 * @type {Readonly<Record<string, string>>}
 */
export const WHY_NOW = Object.freeze({
  "I want to grow": "", "The pay": "Never give pay as the reason.", "The team or company": "Say nothing against a team or a company.",
  [ENDED]: "Say no more about how or why their job ended than they did, and only when an employer asks.", [BACK_AT_WORK]: "Say no more about why they were away than they did, and only when an employer asks.", "I am moving": "", "Only looking": "No employer hears that they are only looking.",
});
/** "Do not mention this to employers", beside the reason they gave me. */
export const KEEP_QUIET = /\b(?:do ?n(?:['’]?t|ot)|never|not to|please no) (?:mention|tell|say|share|disclose|reveal|write|bring)\b(?! (?:no|yes)\b)|\b(?:confidential|secret|between us)\b|\bkeep (?:it|this|that) (?:to yourself|private|quiet)\b/i;
/** @param {Said[]} all */
const careWith = (all) => Object.entries(WHY_NOW).filter(([tap, care]) => care && all.some(({ words }) => words.split(". ").includes(tap))).map(([, care]) => ` ${care}`).join("");
/** What stands under "Your Exit Narrative" until they say it. */
export const NO_REASON_YET = "Not written yet. Never invent a reason for leaving.";
export const inTheirWords = (/** @type {Said[]} */ all) => all.map(({ words, on, ask }) => `${ask ? `Asked "${ask}" ` : ""}${on ? `Said by them on ${on}: ` : ""}"${words}"`).join("\n\n");
/** As they stand on the You page, which is also what a window sends back as what it began from. @param {number | null} years */
export const yearsShown = (years) => (years === null ? "" : yearsWords({ years }).replace(" of experience", ""));
/** What a post asks for. Some write six months as "0.6 years", so under one year I name no number of months. @param {{ min_years: number, max_years?: number }} read */
export const yearsAsked = ({ min_years: years, max_years: most = 0 }) => (most > years ? `${years} to ${most} years` : years < 1 ? "0 to 1 year" : `${years}+ years`);
const experience = (/** @type {Want} */ want) => (isNew(want) ? "New to the work" : yearsWords(want));

/** The one question whose answer is names and nothing else, so the names are read from the words under it. */
export const DREAM_ASKED = "Is there a company you dream of?";

/** What they want of the next job, each under its own heading in their notes. Whoever reads jobs for them has to read all of these (PROFILE_SECTIONS in agent/person.mjs). */
export const WISHES = Object.freeze({ level: "Level They Want", size: "Company Size They Want", drains: "Work They Want Less Of", trade: "What They Would Trade", companies: "Companies They Want" });

/** modes/_profile.md and modes/_brief.md: what the agent reads before it judges any job. @param {Want} want */
export function notesFor(want) {
  const roles = want.tracks.flatMap((track) => track.roles);
  const rules = want.rules.map((rule) => `- ${rule}`).join("\n");
  const office = want.cities.length ? `- An office in ${want.cities.join(" or ")}${want.office ? `, ${officeWords(want.office)}` : ""}: score **${want.remote ? "4.5" : "5.0"}**.` : "- An office job: score **2.5**. They want to work remotely.";
  const from = want.from.join(" or ") || want.country;
  const place = `${want.remote ? `- Remote, open to people living in ${from}: score **5.0**.\n` : ""}${office}
- An office in another city: score **3.0**.
${want.remote ? `- Remote with no country given, or "worldwide": score **4.0** and ask whether ${from} is allowed.` : "- A remote job: score **2.5**. They want to work in an office."}
- Closed to people living in ${from}: score **1.0**.${landsOf(want).includes(want.country) ? "" : `\n- A job in ${want.country}: score **2.0**. They live there now, and picked only places in other countries.`}`;
  const tracks = want.tracks.map((track) => `| **${track.roles.join(" / ")}** | ${track.about} |`).join("\n");
  const pay = [`- **Target:** ${want.goal || NO_PAY}.`, want.payWords ? `- **In their own words:** "${want.payWords}" Ask for the figure that is for this kind of job.` : "", want.floor ? `- **Walk-away:** ${want.floor}. Never tell an employer that.` : "", want.current ? `- **Current pay:** ${want.current}. Private: never tell an employer.` : "", "- **Pay not stated** is not a mark against a job. Keep it and ask."].filter(Boolean).join("\n");
  const level = isNew(want) ? `${experience(want)}. A junior, graduate, trainee or fresher job is exactly what they look for, so never pass one over for that.${isFirstJob(want) ? ` They have no job yet, so a paid internship is worth it too${saidLevel(want, "An internship that can become a job") ? "" : ", after the jobs that stay"}.` : ""} A job that asks for two years or more is a stretch.`
    : want.doctorate !== null ? `${experience(want)}. A research or applied science job counts a doctorate in full, and a post that asks for a PhD or for years of work means them too. Another employer may count only a part of it: such a job is a fit when the work is, and I say what those years were. A junior, trainee or fresher job is below their level, unless it is for people with a new PhD.`
    : `${experience(want)}. My own rule, and not their words: a job that asks for up to one year more fits, and two or more is a stretch.`;
  // Not "Said by them on", which marks a proof for their CV (told.mjs): "a team of 10" that they want is none they had.
  const wishes = Object.entries(WISHES).filter(([key]) => want[/** @type {keyof typeof WISHES} */ (key)].length).map(([key, heading]) => `\n## ${heading}\n\n${inTheirWords(want[/** @type {keyof typeof WISHES} */ (key)]).replaceAll("Said by them on", "Told on")}\n`).join("");
  const profile = `# What the agent knows about ${want.name}

<!-- This file is yours. An update never changes it. The You page edits it in plain words. -->

## Your Target Roles

| Role | The work |
|------|----------|
${tracks}
${want.more.length ? `\nWhat they want more of. ${inTheirWords(want.more)}\n` : ""}${wishes}
## Your Adaptive Framing

Lead with the work on the CV that is closest to the job.${want.more.length ? ` Where the job has more of it, lead with what they want more of: ${want.more.map(({ words }) => `"${words}"`).join(" ")}` : ""}

## Your Natural Level & Company-Stage Calibration

${level}
${want.liked.length ? `\nReal jobs they said yes to when we met: ${want.liked.map(({ words }) => `"${words}"`).join(" ")} They have applied to none of them.\n` : ""}
## Your Exit Narrative

${want.leaving.length ? `${inTheirWords(want.leaving)}\n\nThis was said to their agent. ${want.leaving.some(({ words }) => KEEP_QUIET.test(words)) ? "They asked that no employer hears it. Never bring it up, and say only what they look for." : `To an employer, say it kindly and in a sentence.${careWith(want.leaving)}`}` : NO_REASON_YET}
${want.corrected.length ? `\n${inTheirWords(want.corrected)}\n\nThis was said to their agent about their CV. What the CV does not say, an employer hears only when they ask, kindly and in a sentence.\n` : ""}
## Your Cross-cutting Advantage

Not written yet. Take it from what the CV shows most often, never from the job post.

## Your Portfolio / Demo

${want.portfolio || "None given."}

## Your Comp Targets

${pay}

## Dealbreakers (hard no)

${rules}

## Your Negotiation Scripts

- Ask for their range first. ${want.goal ? `When they press for a number, say: ${want.goal}.` : "They have not settled on a number, so give none."}

## Your Location Policy

${place}
${want.place.length ? `\n${inTheirWords(want.place)}\n` : ""}`;
  const brief = `# ${want.name}: the short version

## Identity
${level} Based in ${want.country}.

## Target Archetypes

${roles.map((role) => `- ${role}`).join("\n")}

## Comp Strategy

${pay}

## Location Scoring
${place}
${want.place.length ? `${inTheirWords(want.place)}\n` : ""}
## Hard DQ Criteria — instant FAIL (< 3.0)
${rules || "- None given."}
`;
  return { profile, brief };
}

const names = (/** @type {{ company: string }[]} */ forms) => new Intl.ListFormat("en-GB").format(forms.map(({ company }) => company));
/** What else changed with a fact: the forms that are ready to send say it too now, or wait for a new answer. A long answer is not repeated. @param {{ company: string, says: string }[]} forms */
export function alsoSays(forms) {
  const [say, wait] = [forms.filter(({ says }) => says), forms.filter(({ says }) => !says)];
  const what = say.length === 1 && /\d/.test(say[0].says) && say[0].says.length <= 24 ? say[0].says : "so";
  return [say.length > 0 && `Your ${say.length === 1 ? `application to ${names(say)} says ${what}` : `applications to ${names(say)} say so`} now too.`, wait.length > 0 && `Your ${wait.length === 1 ? "application" : "applications"} to ${names(wait)} ${wait.length === 1 ? "needs" : "need"} a new answer from you.`].filter(Boolean).join(" ");
}

/** The companies in lines they typed. "Acme, Globex and Initech" are three, or none of them would be avoided. "Acme, Inc.", "Stone and Reed", "Stone, Reed and Partners" and whatever stands in quotes are one. @param {string[]} lines @param {string[]} [kept] the names on the list already, which stay whole */
export const companiesIn = (lines, kept = []) => [...new Set(lines.flatMap((line) => {
  const quoted = /^\s*["“”'](.+)["“”']\s*$/.exec(line)?.[1];
  if (quoted) return [quoted];
  if (kept.includes(line.trim()) || /\s(?:and|&)\s+(?:partners|associates|sons|brothers|co\.?|company)\s*$/i.test(line)) return [line];
  const names = line.split(/[,;](?!\s*(?:inc|incorporated|corp|corporation|co|company|llc|llp|lp|ltd|limited|pvt|private|pte|pty|plc|gmbh|ag|s\.?a|b\.?v|n\.?v)\b)/i);
  return names.length > 1 ? [...names.slice(0, -1), ...names[names.length - 1].split(/\s+and\s+/i)] : names;
}).map((name) => name.trim()).filter(Boolean))];
