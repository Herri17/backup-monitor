<script lang="ts">
  // Small "?" link to a place in the documentation (opens GitHub in a new tab).
  import { docUrl } from '../lib/docs.ts';
  import Icon from './Icon.svelte';

  let { doc, label = 'Dokumentation' }: { doc: string; label?: string } = $props();
</script>

<a class="doc-link" href={docUrl(doc)} target="_blank" rel="noopener noreferrer" title="{label} öffnen" aria-label="{label} öffnen"><Icon name="help" /></a>
