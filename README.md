# Примос БГ

Сайт за записване на час. Работи на адреса http://localhost:3847

## Какво трябва да има компютърът

Инсталирайте Node.js LTS от https://nodejs.org

След инсталацията затворете терминала и го отворете отново.

## Сваляне

1. Влезте в GitHub.
2. Отворете https://github.com/petyatodorova9004-arch/primos-bg
3. Изберете клона `cursor/primos-bg-site`.
4. Натиснете **Code**, после **Download ZIP**.
5. Разархивирайте архива.

Ако имате Git:

```powershell
git clone -b cursor/primos-bg-site https://github.com/petyatodorova9004-arch/primos-bg.git
cd primos-bg
```

## Стартиране

Отворете терминала в папката, в която се вижда файлът `server.js`.

Проверка:

```powershell
dir server.js
```

Ако файлът не се показва, влезте в подпапката и проверете пак:

```powershell
cd primos-bg
dir server.js
```

Стартиране:

```powershell
node server.js
```

Когато се появи редът `Примос БГ: http://localhost:3847`, отворете този адрес в браузъра.

Сайтът работи, докато прозорецът е отворен. Спира се с `Ctrl+C`.

## Вход за собственика

В сайта отворете **За собственика**.

Ако паролата не е сменяна, тя е `primos1939`.

## Ако има грешка

`node is not recognized` означава, че Node.js не е инсталиран или терминалът не е пуснат отново след инсталацията.

`EADDRINUSE` и порт `3847` означава, че сайтът вече е пуснат. Не го стартирайте втори път. Отворете http://localhost:3847

`Cannot find module` означава, че терминалът не е в папката със `server.js`. Влезте в нея и пуснете командата отново.
