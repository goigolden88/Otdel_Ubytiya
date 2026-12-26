# Сборка под Android у себя

Нужны Node.js 22.18+ и Android Studio (в ней — Android SDK и Java).

```
npm run android         сборка игры и перенос сюда
npm run android:open    открыть в Android Studio, дальше Run на телефон по USB
```

Версия APK — из `package.json`, номер сборки — из переменной `GITHUB_RUN_NUMBER`; локально её нет, и номер — 1.

**Поверх APK со страницы «Релизы» локальная сборка так не встанет:** её номер меньше. Android Studio предложит удалить прежнюю игру — вместе с ней пропадут партии. Чтобы встала поверх, задайте `GITHUB_RUN_NUMBER` не меньше номера установленной сборки (он на титуле игры) перед запуском Android Studio или `./gradlew installDebug`.

## Грабли на Windows

- **Путь к клону — только латиница**, например `D:\Games\otdel_ubytiya`. С кириллицей в пути Android Gradle Plugin на Windows не собирает.
- **«Repository not found» при `git clone` без окна входа** — Git помнит другой аккаунт GitHub. Логин в адресе клона: `git clone https://<логин>@github.com/goigolden88/Otdel_Ubytiya.git`.
- **Gradle JVM — 21** (Settings → Build, Execution, Deployment → Build Tools → Gradle → Gradle JDK), как в CI. Свежую Java 25, которую предлагает Studio, Gradle 8.14 не понимает.
- **«Could not GET repo.maven.apache.org»** — Maven Central не отдаёт зависимости с этой машины. Обход без правки проекта: файл `%USERPROFILE%\.gradle\init.d\mirror.gradle` подменяет Maven Central на зеркало Google:

  ```groovy
  def mirror = 'https://maven-central.storage-download.googleapis.com/maven2/'
  def swap = { repos ->
    repos.withType(MavenArtifactRepository).configureEach { r ->
      if (r.url.toString().contains('repo.maven.apache.org') || r.url.toString().contains('repo1.maven.org')) r.url = mirror
    }
  }
  settingsEvaluated { s -> swap(s.pluginManagement.repositories); swap(s.dependencyResolutionManagement.repositories) }
  allprojects { swap(buildscript.repositories); swap(repositories) }
  ```

- Телефон по USB: режим разработчика, «Отладка по USB», на Samsung — выключить «Автоблокировщик» и поставить USB-драйвер Samsung.
