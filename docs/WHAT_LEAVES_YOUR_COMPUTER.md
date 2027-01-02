# What leaves your computer

Your CV, jobs, contacts and pay are kept in the Callback folder, which only your own account can read, and git ignores them. This is all that goes out:

| To | What |
|---|---|
| Anthropic, through your own Claude Code | Your CV, your notes and what you tell Callback about yourself and your pay: what you want, the least you would take and what you earn now. Your LinkedIn page and what another AI knows about you, if you give them. Job posts, the forms you fill in or have ready, and the letters and messages it writes, with your changes. Your interviews, your practice answers and code, how your applications went and the jobs you turn down. The emails, offers, documents and links you give it or save in the folder you chose, and what companies where you applied wrote to your Gmail, if you connect it. The person you want to write to, with the messages between you. Your public work on GitHub, and the notes, file names, package names and change messages of the repositories you tick or link to, never the code files. A finished test you ask it to check, with its code. Claude Code sends requests to Anthropic only. Whether Anthropic may train on it is your choice, at claude.ai/settings/data-privacy-controls. It keeps what it gets for 30 days, or for five years if you allow that. |
| Google, through Claude’s own connection to Gmail, only if you connect it | Searches of your mailbox for the companies where you applied or have an application ready, and the replies to them, as drafts. The emails found reach your computer through Anthropic, and only those about your applications go to Claude. Callback can send, move and delete nothing there. |
| Claude's web search | The company and its website, the title, level, place and subject of the job, the link to the post, the country you live in, and skills that jobs ask for and your CV does not show. To find who to write to, also the person the post names and who has just taken over a team there. Never your CV or your notes. |
| The employer's own page, while its form is filled in with you | Your answers, your CV and your letter. The page, and anything it loads, can see and send them before you press Submit. |
| Job boards such as Greenhouse, Lever and Ashby, companies' own sites, links you give it, and pages Claude's web search finds | Requests for their pages, in Callback's own name. Himalayas and 4 Day Week also get the country you live in. |
| `storage.stapply.ai`, GitHub and gov.uk | Requests for public lists: open jobs, companies that hire, and employers that can sponsor a visa. |
| GitHub | Your username, if you give it, to read your public work. If GitHub's own program is signed in on your computer, your account, only to read what you ask for. |
| GitHub, once a day or when you ask | Which version is the newest, with nothing about you in it. |
| Google, Apple or Microsoft, whichever makes your browser | Your voice, only after you press Speak or a microphone, and only when your computer cannot turn it into words itself. In Callback's own window it never leaves your Mac, when that window was made on macOS 26 or later with Apple's newest command line tools. The first time, your browser or your Mac may ask them for the parts it needs for your language. |
| GitHub, npm, Playwright, nodejs.org and claude.ai | Requests for the parts, only while installing or updating. From claude.ai it is Claude's own installer, only when Claude Code is not there yet and you say yes. |

Callback never reads sites whose rules keep software out, such as LinkedIn, Naukri and Glassdoor. Claude's web search can still quote them. When any other site refuses software or asks for a bot check, Callback stops there and gives you the link.

Callback has no password, so anyone who can log in to this computer can open it while it runs.

The website and Settings show the same list, and a test keeps the three alike (`web/src/lib/leaves.mjs`). [DATA_CONTRACT.md](DATA_CONTRACT.md) says which files are yours and what is in them.
