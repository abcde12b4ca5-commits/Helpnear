HOW TO UPLOAD (GitHub website)
1. Unzip this file on your computer first. GitHub cannot read a .zip.
2. In your repository: Add file > Upload files. Drag the unzipped folders (docs, firebase, functions, src, tests, worker) and package.json.
   GitHub keeps the folder paths and replaces the old files.
3. The three dot-*.txt files: upload them, then rename each one on GitHub (pencil icon > file name):
   dot-gitignore.txt -> .gitignore
   dot-firebaserc.txt -> .firebaserc   (also change REPLACE_WITH_FIREBASE_PROJECT_ID inside it)
   dot-env.example.txt -> .env.example
4. Commit. Before publishing firebase/firestore.rules run: npm run test:rules
