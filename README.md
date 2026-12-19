# 🧩 Puzzle-Helfer

Eine Web-App, die beim Puzzeln hilft – auch bei großen Puzzles **bis 10 000 Teile**: Foto von ausgebreiteten Teilen machen, die App erkennt die Teile, sortiert sie in **Ecken, Randteile und Innenteile** und zeigt mit einem Foto vom Motiv (Kartonbild), **wohin jedes Teil gehört**.

**Direkt im Browser benutzen:** https://sortelba.github.io/puzzle-helper/

Alles läuft nur im Browser. Fotos werden nirgendwo hochgeladen.

## So geht's

1. **Dein Puzzle:** Teilezahl eingeben und ein Foto vom Motiv hochladen. Die App schlägt das Raster (Reihen × Spalten) vor.
2. **Teile fotografieren:** Bei großen Puzzles portionsweise, etwa 100–500 Teile pro Foto.
3. **Erkennung prüfen:** Falsch erkannte Teile antippen und korrigieren.
4. **Plätze finden:** Es gibt zwei Ansichten, beide zum Vergrößern und Verschieben:
   - **Fertiges Puzzle:** alle Teile dieses Fotos an ihrem Platz. Falsch? Zwei Plätze antippen = tauschen.
   - **Schritt für Schritt:** links wird das nächste Teil auf deinem Foto eingekreist, rechts siehst du, wohin es gehört und wie herum. Reihenfolge: Ecken → Rand → Innenteile.
5. **„Alle Teile dieses Fotos gelegt – nächstes Foto“:** Die App merkt sich die belegten Plätze und vergibt sie nicht mehr.

Der Fortschritt wird im Browser gespeichert (IndexedDB). Man kann also über Tage weitermachen – allerdings nur auf demselben Gerät im selben Browser.

Zum Ausprobieren gibt es Beispiel-Puzzles mit 48, 108, 1 000 und 10 000 Teilen.

## Was zuverlässig funktioniert – und was nicht

Gemessen mit den eingebauten Beispiel-Puzzles (selbst erzeugte Bilder, keine echten Fotos):

| Puzzle | Teile pro Foto | richtig zugeordnet | davon „sicher“/„mittel“ richtig | Zeit pro Foto |
|---|---|---|---|---|
| 48 Teile | alle | 48 von 48 | 100 % | < 1 s |
| 108 Teile | alle | 108 von 108 | 100 % | < 1 s |
| 1 000 Teile | 200 | ca. 75 % | ca. 99 % | < 1 s |
| 10 000 Teile | 300 | ca. 55 % | ca. 99 % | ca. 3 s |

- Teile, die als **„unsicher“** markiert sind, liegen oft falsch (meist einfarbige Flächen wie Himmel, wo viele Plätze gleich aussehen). Die App sagt das ehrlich, statt so zu tun, als wäre sie sicher – dort anprobieren.
- Mit **echten Fotos** (Schatten, schräge Perspektive, Spiegelungen, Kartonbild in anderer Farbe) ist mit schlechteren Werten zu rechnen. Ein gutes, scharfes Motiv-Foto ist bei großen Puzzles entscheidend.
- **Ohne Motiv-Foto** kann die App keine Position bestimmen; sie sortiert dann nur (Ecken, Rand, Innen – jeweils nach Farbe).
- Die App löst das Puzzle nicht allein aus der Form der Teile. Die Form (gerade Kanten, Nasen/Löcher) wird zur Typ-Erkennung, für die Drehung und zur Kontrolle benachbarter Teile genutzt.

## Technik

Reines HTML/CSS/JavaScript ohne Bibliotheken und ohne Server (läuft auf GitHub Pages):

- Trennung vom Hintergrund über den Farbabstand (Lab-Farbraum) zur Randfarbe des Fotos, automatische Schwelle, Aufräumen (Öffnen/Schließen), zusammenhängende Flächen.
- Ausrichtung jedes Teils: Drehwinkel, bei dem sich die geraden Kantenstücke auf vier Linien sammeln; daraus der „Körper“ des Teils, gerade Kanten → Ecke/Rand/Innen, Nase/Loch je Seite.
- Zuordnung: 4×4-Farbraster je Teil gegen jede freie Rasterzelle des Motivs (4 Drehungen; bei sehr vielen Teilen pro Foto Vorauswahl über drehungsunabhängige Farben). Exakte Zuordnung mit der Ungarischen Methode bei kleinen Mengen, sonst „beste Paare zuerst“. Farbangleich zwischen Teile- und Motiv-Foto aus den sichersten Paaren, danach Verfeinerung über passende Nasen/Löcher benachbarter Teile.
- Zoom-Ansichten zeichnen nur den sichtbaren Ausschnitt, damit auch 10 000 Plätze flüssig bleiben.
