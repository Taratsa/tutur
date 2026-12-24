<script lang="ts">
  import type { IconDefinition } from "@fortawesome/fontawesome-svg-core";
  import { FontAwesomeIcon } from "@fortawesome/svelte-fontawesome";
  import { faGithub } from "@fortawesome/free-brands-svg-icons";
  import {
    faArrowRight,
    faArrowTrendUp,
    faBookOpen,
    faCheckCircle,
    faCircleInfo,
    faCode,
    faCommentDots,
    faDatabase,
    faFileCode,
    faHouse,
    faArrowUpRightFromSquare,
    faXmark,
    faLayerGroup,
    faLink,
    faMagnifyingGlass,
    faMusic,
    faFeather,
    faRightLeft,
    faTable,
    faTerminal,
  } from "@fortawesome/free-solid-svg-icons";

  interface Props {
    name: string;
    size?: number;
  }

  let { name, size = 20 }: Props = $props();
  const icons: Record<string, IconDefinition> = {
    home: faHouse,
    book: faBookOpen,
    check: faCheckCircle,
    link: faLink,
    swap: faRightLeft,
    comment: faCommentDots,
    trend: faArrowTrendUp,
    info: faCircleInfo,
    search: faMagnifyingGlass,
    arrow: faArrowRight,
    github: faGithub,
    database: faDatabase,
    table: faTable,
    code: faCode,
    file: faFileCode,
    layers: faLayerGroup,
    music: faMusic,
    feather: faFeather,
    terminal: faTerminal,
    external: faArrowUpRightFromSquare,
    close: faXmark,
  };
</script>

<FontAwesomeIcon icon={icons[name] ?? faCircleInfo} style={`font-size: ${size}px`} />
