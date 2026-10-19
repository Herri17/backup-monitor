<script lang="ts">
  // BogerPass stamp mark + product name. Like the wordmark: first word in
  // `text`, second in `accent-strong`, same weight.
</script>

<a class="brand" href="#/" aria-label="PBS Monitor, zur Übersicht">
  <img class="mark light" src="/icon-light.svg" alt="" width="34" height="34" />
  <img class="mark dark" src="/icon-dark.svg" alt="" width="34" height="34" />
  <span class="name"><span>PBS</span> <span class="accent">Monitor</span></span>
</a>

<style>
  .brand {
    display: inline-flex;
    align-items: center;
    gap: 10px;
    text-decoration: none;
    color: var(--text);
  }
  .name {
    font-family: var(--font-brand);
    font-weight: 500;
    font-size: 1.15rem;
    letter-spacing: 0;
    white-space: nowrap;
  }
  .accent {
    color: var(--accent-strong);
  }
  .mark.dark {
    display: none;
  }
  @media (prefers-color-scheme: dark) {
    :global(:root:not([data-theme='light'])) .mark.light {
      display: none;
    }
    :global(:root:not([data-theme='light'])) .mark.dark {
      display: inline;
    }
  }
  :global(:root[data-theme='dark']) .mark.light {
    display: none;
  }
  :global(:root[data-theme='dark']) .mark.dark {
    display: inline;
  }
</style>
