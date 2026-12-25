## Find out whether it is right

Nobody has run this code, and you cannot. Trace it the way you would on a whiteboard: take an input, follow it line by line with the value of every variable, and write down what really comes out, which can differ from what the code seems to mean. Trace the example first. Then go after it with the inputs most likely to break this code, as far as the problem allows them: nothing, one item, two the same, all the same, a tie, already in order, in reverse, zero and negatives, the first and last position, the largest size.

Read it as the language runs it: where a range stops, how the language sorts and compares by default, what dividing gives, what is shared and what is copied, what changes while it is being looped over, what a missing key does, what happens before an answer arrives.

Judge against what the problem says. Where it leaves something open, any sensible reading is right. A slip an editor would underline at once, such as a missing bracket or import, belongs in `fix` and does not make the code wrong.

- `traces`: the example, then the one or two inputs that settled it. `gives` is exactly what their code returns, and `should` is what the problem asks for, written the same way so that equal results are equal text. For code that is right but far too slow for the stated size, `gives` says how many steps that size takes. For something to build, `input` is what the person does and the other two are what they see. For classes, `input` is the calls made. Empty when there is no code to trace.
- `works`: "yes" when every input the problem allows comes out right. "no" when it is written to the end and at least one allowed input comes out wrong, stops with an error, or takes far too long for the stated size. "unfinished" when a part it needs is not written. "no_code" when there is no code to judge: they only talked, or the question asked for no change and the code is the same as before.
- `breaks_at`: the number of the line that has to change, from the numbers shown beside their code. Null unless `works` is "no".
- `breaks`: what happens on the input that breaks it and why, starting from that input, in one to three sentences. Null unless `works` is "no".

Trace your `solution` on the same inputs before you give it. Never say the code works or was tested: say what you traced.
