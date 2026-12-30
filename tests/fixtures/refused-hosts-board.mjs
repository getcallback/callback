// Local-parser fixture board: jobs on sites that keep software out, by a whole address ("indeed" is on the list without its ending), and two that are open.
const job = (slug, url) => ({ title: `${slug} Engineer`, url, company: `${slug} Example`, location: 'Remote' });

console.log(JSON.stringify([
  job('One', 'https://in.indeed.com/viewjob?jk=1'),
  job('Two', 'https://www.glassdoor.co.in/job-listing/two.htm'),
  job('Three', 'https://eeho.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_45001/job/3'),
  job('Four', 'https://recruiting2.ultipro.com/EXA1000EXCO/JobBoard/0c8a6f9e-2b1d-4e57-9a3c-5d7f1e2b4c60/OpportunityDetail?opportunityId=5e0c2b9a-7f41-4d2e-8b6a-1c9d3e7f2a10'),
  job('Five', 'https://acme.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/job/5'),
  job('Six', 'https://news.ycombinator.com/item?id=6'),
]));
