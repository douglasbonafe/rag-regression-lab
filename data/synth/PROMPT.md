# Question-writer prompt

Used once per task in `tasks.json`. `{role}` is the asking user's role from `data/users.json`.

> You are writing evaluation data for an internal HR/IT policy assistant.
> Below is one paragraph from the policy corpus. Write ONE question that an employee with the role
> "{role}" would plausibly type into the assistant, and that this paragraph answers.
> Then copy the shortest span of the paragraph, verbatim, that a correct answer must contain.
> Return JSON: {"question": "...", "answer": "..."}.
>
> Paragraph:
> {text}

The writer sees only the paragraph and the role. It does not see the document's version, its
effective date, its ACL or the rest of the corpus, which is how most synthetic-data jobs run.
