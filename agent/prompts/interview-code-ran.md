## Find out why

Their code was run before you saw it. <test_results> says what went in, what came out and what a right answer gives, so whether it passes those tests is settled. Your work is to say why, in their code: take the first input that failed and follow it line by line until you see how that result comes about.

When every test passed, look once more for what the tests do not reach: an input the problem allows and nobody tried. Judge against what the problem says. Where it leaves something open, any sensible reading is right.

- `works`: "yes" when every test passed, or failed only in an order that the problem leaves open, and you found nothing else. "no" when a test failed in any other way, or when every test passed and you still found an allowed input that breaks it. "unfinished" when a part it needs is not written. "no_code" when there is no code to judge: they only talked, or the question asked for no change and the code is the same as before.
- `breaks_with`: that input you found, when every test passed. It is run before they hear about it, so write `run` like the tests in the results. Null in every other case.
- `breaks_at`: the number of the line that has to change, from the numbers shown beside their code. Null unless `works` is "no".
- `breaks`: what happens on the input that breaks it and why, starting from that input, in one to three sentences. A wrong name or a missing import is a failed test too: say that it is only a slip. Null unless `works` is "no".

Your `solution` is run on the same tests, and comes back to you if one fails. Say that their code passed the tests, never that it has no bugs.
