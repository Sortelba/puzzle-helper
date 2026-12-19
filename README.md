# 🧩 Puzzle-Helfer

Eine kleine Web-App, die beim Puzzeln hilft: Foto von den ausgebreiteten Teilen machen, die App erkennt die Teile, sortiert sie in **Ecken, Randteile und Innenteile** und zeigt – mit einem Foto vom Motiv (Kartonbild) – **wohin jedes Teil gehört**.

**Direkt im Browser benutzen:** https://sortelba.github.io/puzzle-helper/

Alles läuft nur im Browser. Fotos werden nirgendwo hochgeladen.

## So geht's

1. Teilezahl eingeben.
2. Foto der ausgebreiteten Teile hochladen (am Handy geht auch direkt die Kamera).
3. Optional, aber empfohlen: Foto vom Motiv (nur das Bild, gerade).
4. „Teile erkennen“ – Ergebnis prüfen und falls nötig antippen und korrigieren.
5. „Puzzle zusammensetzen“ – dann gibt es zwei Ansichten:
   - **Fertiges Puzzle:** alle erkannten Teile an ihrem Platz. Falsch? Zwei Plätze antippen = tauschen.
   - **Schritt für Schritt:** links wird das nächste Teil auf deinem Foto eingekreist, rechts siehst du, wohin es gehört und wie herum. Reihenfolge: Ecken → Rand → Innenteile.

Zum Ausprobieren gibt es einen Knopf „Beispiel ausprobieren“, der ein Beispiel-Puzzle erzeugt.

## Was zuverlässig funktioniert – und was nicht

- **Gut:** Teile vom Untergrund trennen (einfarbiger Untergrund, Teile berühren sich nicht), Ecken und Randteile an den geraden Kanten erkennen, Teile mit deutlichen Farben/Mustern dem richtigen Platz zuordnen.
- **Schwierig:** einfarbige Flächen (Himmel, Wasser) – dort sehen viele Teile gleich aus. Die App markiert solche Teile als „mittel“ oder „unsicher“ statt so zu tun, als wäre sie sicher. Die Form der Nasen und Löcher wird genutzt, um Drehung und Nachbarn zu prüfen, aber nicht um ein Puzzle allein aus der Form zu lösen.
- **Ohne Motiv-Foto** kann die App keine Position bestimmen; sie sortiert dann nur (Ecken, Rand, Innen – jeweils nach Farbe).
- Bei sehr vielen Teilen auf einem Foto (500+) werden die Teile im Bild sehr klein und die Erkennung ungenauer.

## Technik

Reines HTML/CSS/JavaScript ohne Bibliotheken und ohne Server (läuft auf GitHub Pages):

- Trennung vom Hintergrund über den Farbabstand (Lab-Farbraum) zur Randfarbe des Fotos, automatische Schwelle (Otsu), Aufräumen (Öffnen/Schließen), zusammenhängende Flächen.
- Ausrichtung jedes Teils: Drehwinkel, bei dem sich die geraden Kantenstücke auf vier Linien sammeln; daraus der „Körper“ des Teils und gerade Kanten → Ecke/Rand/Innen, sowie Nase/Loch je Seite.
- Zuordnung: 4×4-Farbraster je Teil vs. Rasterzelle im Motiv (Farbangleich zwischen beiden Fotos), gerade Kanten müssen am Puzzlerand liegen; globale Zuordnung mit der Ungarischen Methode, danach Verfeinerung über passende Nasen/Löcher der Nachbarn.
