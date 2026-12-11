# Incentivi Casa FVG

Web app (installabile su telefono e computer) che raccoglie bandi, contributi e bonus per **comprare o ristrutturare casa in Friuli Venezia Giulia**, più le agevolazioni nazionali.

## Come funziona
- **Sito statico su GitHub Pages**: sempre online, nessun server da tenere acceso.
- **Controllo automatico** (`.github/workflows/aggiorna.yml`): tre volte al giorno legge le pagine della Regione FVG e Google News, salva i risultati in `data/novita.json` e il sito si aggiorna da solo.
- **Pulsante Aggiorna**: scarica subito gli ultimi dati.
- **Installabile (PWA)**: su Android "Installa app", su iPhone "Aggiungi a schermata Home". Funziona anche offline.

## Aggiornare le schede
Le schede degli incentivi sono in `data/incentivi.json`. Per modificarne una basta modificare il file su GitHub (icona matita) e salvare: in un minuto il sito è aggiornato. Aggiorna anche `verificato_il`.

## Forzare un controllo subito
Tab **Actions** → *Controllo nuovi bandi* → **Run workflow**.

## Nota
Le informazioni sono orientative e non sostituiscono le pagine ufficiali della Regione, dell'Agenzia delle Entrate, del GSE o di Consap.
