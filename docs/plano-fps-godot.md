# Plano: FPS tático desktop em Godot

## Contexto
O FPS de hoje é web (Three.js + React + Socket.io, servidor Node em `games/fps/server`).
A meta é um jogo desktop instalável, com gráficos, movimento e resposta muito melhores.
O estilo é de tiro tático parecido com CS 1.6. Mas o jogo é **original**: mapas, nomes, armas, arte e sons são próprios, sem copiar o CS.

Decisões do usuário:
- Engine: Godot 4.x, refeito do zero, em GDScript.
- Servidor: Godot headless, que roda o mesmo código do jogo e tem a palavra final sobre o estado.
- Modos: LAN, online com servidor dedicado e web.
- Web: export web do Godot, se não ficar pesado. Se ficar, o Three.js antigo continua como versão web.
- Regras: rounds com bomba, economia e loja, recoil e spread reais, granadas HE, flash e fumaça.
- Prioridades: netcode e latência, gráficos, movimento.
- Assets: livres CC0 (Kenney, Poly Haven, Quaternius) e gerados por script.
- MVP: 1 mapa, 5v5, só LAN.

## Estrutura
Novo projeto em `fps-godot/`, no mesmo repo:
- `core/`: regras puras, sem nó visual (movimento, armas, recoil, rounds, economia). O servidor e o cliente usam o mesmo código.
- `net/`: cada tick é um passo fixo de simulação, com 64 por segundo. Usa ENet (UDP) no desktop e WebSocket na web.
- `client/`: render, HUD, input, áudio 3D e menus.
- `server/`: entrada headless, com o loop da partida e os bots.
- `maps/`: mapa em GridMap ou CSG, com luz pré-calculada (LightmapGI).
- `tools/`: scripts que geram assets, nos moldes dos `scripts/games/fps/assets/build-*.mjs`.

Porto do código atual, só a lógica, reescrita em GDScript:
- `games/fps/shared/movement.ts` → `core/movement.gd`
- `games/fps/shared/recoil.ts` e `weapons.ts` → `core/weapons.gd`
- `games/fps/shared/hitboxes.ts` → hitboxes por osso do esqueleto
- `games/fps/server/fps-bots.ts` → `server/bots.gd`

Os testes `.test.ts` atuais viram a referência para os testes novos em GUT.

## Etapas
1. **Base (1–2 sem):** projeto Godot, loop de tick fixo, servidor headless e cliente conectando em LAN. Cápsula andando, com previsão no cliente e correção vinda do servidor.
2. **Movimento (1 sem):** aceleração no chão e no ar, strafe no ar, bunny hop, pulo agachado, passos com som. Testes de valores iguais ao `movement.ts`.
3. **Tiro (2 sem):** hitscan com lag compensation, porque o servidor volta as hitboxes no tempo. Recoil em padrão, spread ao andar, headshot, penetração simples. São 6 armas: pistola, pistola pesada, SMG, fuzil A, fuzil B e sniper.
4. **Partida (2 sem):** times, rounds, bomba (plantar e desarmar), economia, loja, freeze time, placar, kill feed.
5. **Granadas (1 sem):** HE com dano por raio, flash por linha de visão e fumaça com volume que bloqueia a visão.
6. **Gráficos (2–3 sem):** renderer Forward+, lightmaps, SDFGI opcional, texturas PBR CC0, mãos e armas em primeira pessoa, partículas, decalques, pós-processo.
7. **Polish do MVP (1 sem):** menu, opções (sensibilidade, FOV, vídeo), bots, instalador Windows (export .exe e Inno Setup).
8. **Depois do MVP:**
   - Servidor online (VPS com o headless em Docker) e lista de servidores.
   - Teste do export web com renderer Compatibility. A meta é 60 fps num PC médio; se não der, a web fica no Three.js.
   - Mais mapas.

## Verificação
- Testes GUT do `core/`, com a lógica de movimento, recoil e economia.
- Uma rodada de bots só no servidor headless (como o `simulate:fps` atual), checando que não trava e que o placar fecha.
- Teste de latência com lag artificial de 100 ms e 2% de perda: o movimento fica liso e o tiro acerta.
- Partida 5v5 em LAN com 2 PCs e bots, mantendo 144 fps no desktop.
- O instalador instala e roda numa máquina limpa.
