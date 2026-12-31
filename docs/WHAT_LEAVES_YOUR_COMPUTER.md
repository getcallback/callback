# What leaves your computer

Your CV, jobs, contacts and pay are kept in the Callback folder, which only your own account can read, and git ignores them. This is all that goes out:

| To | What |
|---|---|
| Anthropic, through your own Claude Code | Your CV, your notes, what you tell Callback about yourself, your LinkedIn page and what another AI knows about you if you give them, your interviews and the jobs you turn down, what you want to be paid, the least you would take and what you earn now if you say so, job posts, the text of the form you fill in or have ready to fill in, the emails and offers you paste in or save in the folder you chose for them, what companies where you applied wrote to your Gmail if you connect it, what you say and the code you write when you practise an interview, the letters and messages it writes and what you change in them, how your applications went, your public work on GitHub, the text of the documents and links you give it, the notes, file names, package names and change messages of the repositories you tick or link to (never the code files), a finished test you ask it to check, with its code, and the person you want to write to, with the messages between you. Claude Code sends requests to Anthropic only. Whether Anthropic may train on it is your choice, at claude.ai/settings/data-privacy-controls. |
| Google, through Claude’s own connection to Gmail, only if you connect it | Searches of your mailbox for the companies where you applied or have an application ready, and the replies to them, as drafts. The emails these searches find come to your computer through Anthropic, and only those about your applications are given to Claude to read. Callback can send, move and delete nothing there. |
| Claude's web search | The company and its website, the job title, level and place, what the job is about, the link to the post, the country you live in, and skills that jobs ask for and your CV does not show. When it looks for who to write to, also the person that the post names, and who has just taken over a team there. Never your CV or your notes. |
| The employer's own page, while its form is filled in with you | Your answers, your CV and your letter. The page, and anything it loads, can see them before you press Submit, and a page can send them by itself. |
| Job boards such as Greenhouse, Lever and Ashby, companies' own sites, links you give it, and pages Claude's web search finds | Requests for their pages, in Callback's own name. Himalayas and 4 Day Week also get the country you live in, because they list jobs by country. |
| `storage.stapply.ai`, GitHub and gov.uk | Requests for public lists: open jobs, about 90 of the 110 MB of each search, companies that hire, and employers that can sponsor a visa. |
| GitHub | Your username, if you give it, to read your public work. If GitHub's own program is signed in on your computer, your account, only to read what you ask Callback to look at. |
| GitHub, once a day | The question which version of Callback is the newest, with nothing about you in it. |
| Google, Apple or Microsoft, whichever makes your browser | Your voice, only after you press Speak or a microphone, and only when your computer cannot turn it into words itself. In Callback's own window it never leaves your Mac, when that window was made on macOS 26 or later with Apple's newest command line tools. The first time, your browser or your Mac may ask them for the parts it needs for your language. |
| GitHub, npm, Playwright, nodejs.org and claude.ai | Requests for the parts, only while installing or updating. From claude.ai it is Claude's own installer, only when Claude Code is not there yet and you say yes. |

Callback never reads sites whose rules keep software out, such as LinkedIn, Naukri and Glassdoor. Claude's web search can still quote them, so every fact about a company shows where it came from. When any other site refuses software or asks for a bot check, Callback stops there and gives you the link.

Callback has no password, so someone else who can log in to the same computer could open it while it runs.

The website and Settings show the same list, and a test keeps the three alike (`web/src/lib/leaves.mjs`). [DATA_CONTRACT.md](DATA_CONTRACT.md) says which files are yours and what is in them.
