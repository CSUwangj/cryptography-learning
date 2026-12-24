# Affine Cipher

Ordinary Lab prose stays readable on narrow screens.

This is **bold**, this is *emphasized*, and this is `copy-this-command-without-changing-its-value-0123456789`.

Inline math stays intact: {% math tex="a_0 + a_1 + a_2 + a_3 + a_4 + a_5 + a_6 + a_7 + a_8 + a_9" /%}.

```python
print("this-is-a-wide-command-value-that-must-remain-copyable-0123456789")
```

| Header | Value |
| --- | --- |
| wide-row | this-is-a-wide-table-value-that-must-remain-intact-0123456789 |

```math
a_0 + a_1 + a_2 + a_3 + a_4 + a_5 + a_6 + a_7 + a_8 + a_9 + a_{10}
```

[Lab notes](../notes.md) and [reference notes][notes].

**Inline image**

![Lab diagram](../diagram.png)

**Reference-style image (same file)**

![Reference diagram][diagram]

[notes]: ../notes.md
[diagram]: ../diagram.png

The old forms $x^2$ and $$x+y$$ appear as text.

::: warning Old callout

This paragraph stays visible.

:::

The tag `{% math tex="x^2" /%}` is literal inside code.

```text
{% callout title="Example only" %}
{% /callout %}
```

> Keep a record of the input.

- Read the notes.
- Check the input.

{% callout title="Notes" icon="book" %}

Read the notes before continuing.

{% /callout %}

{% callout title="Hint" intent="primary" %}

Start with a short input.

{% /callout %}

{% callout title="Result saved" intent="success" %}

You can continue.

{% /callout %}

{% callout title="Check the input" intent="warning" %}

Check the input length.

{% /callout %}

{% callout title="Input unavailable" intent="danger" %}

Reload the page after correcting the document.

{% /callout %}
