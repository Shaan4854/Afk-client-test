@rem
@rem Copyright 2015 the original author or authors.
@rem
@rem Licensed under the Apache License, Version 2.0 (the "License");
@rem you may not use this file except in compliance with the License.
@rem You may obtain a copy of the License at
@rem
@rem      https://www.apache.org/licenses/LICENSE-2.0
@rem
@rem Unless required by applicable law or agreed to in writing, software
@rem distributed under the License is distributed on an "AS IS" BASIS,
@rem WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
@rem See the License for the specific language governing permissions and
@rem limitations under the License.
@rem
@rem SPDX-License-Identifier: Apache-2.0
@rem

@if "%DEBUG%"=="" @echo off
@rem ##########################################################################
@rem
@rem  engine startup script for Windows
@rem
@rem ##########################################################################

@rem Set local scope for the variables with windows NT shell
if "%OS%"=="Windows_NT" setlocal

set DIRNAME=%~dp0
if "%DIRNAME%"=="" set DIRNAME=.
@rem This is normally unused
set APP_BASE_NAME=%~n0
set APP_HOME=%DIRNAME%..

@rem Resolve any "." and ".." in APP_HOME to make it shorter.
for %%i in ("%APP_HOME%") do set APP_HOME=%%~fi

@rem Add default JVM options here. You can also use JAVA_OPTS and ENGINE_OPTS to pass JVM options to this script.
set DEFAULT_JVM_OPTS=

@rem Find java.exe
if defined JAVA_HOME goto findJavaFromJavaHome

set JAVA_EXE=java.exe
%JAVA_EXE% -version >NUL 2>&1
if %ERRORLEVEL% equ 0 goto execute

echo. 1>&2
echo ERROR: JAVA_HOME is not set and no 'java' command could be found in your PATH. 1>&2
echo. 1>&2
echo Please set the JAVA_HOME variable in your environment to match the 1>&2
echo location of your Java installation. 1>&2

goto fail

:findJavaFromJavaHome
set JAVA_HOME=%JAVA_HOME:"=%
set JAVA_EXE=%JAVA_HOME%/bin/java.exe

if exist "%JAVA_EXE%" goto execute

echo. 1>&2
echo ERROR: JAVA_HOME is set to an invalid directory: %JAVA_HOME% 1>&2
echo. 1>&2
echo Please set the JAVA_HOME variable in your environment to match the 1>&2
echo location of your Java installation. 1>&2

goto fail

:execute
@rem Setup the command line

set CLASSPATH=%APP_HOME%\lib\engine.jar;%APP_HOME%\lib\mcprotocollib-1.21.4.jar;%APP_HOME%\lib\nbt-3.0.0.Final.jar;%APP_HOME%\lib\adventure-text-serializer-json-legacy-impl-4.17.0.jar;%APP_HOME%\lib\adventure-text-serializer-json-4.17.0.jar;%APP_HOME%\lib\adventure-api-4.17.0.jar;%APP_HOME%\lib\adventure-nbt-4.17.0.jar;%APP_HOME%\lib\adventure-key-4.17.0.jar;%APP_HOME%\lib\adventure-text-serializer-gson-4.17.0.jar;%APP_HOME%\lib\gson-2.11.0.jar;%APP_HOME%\lib\slf4j-nop-2.0.9.jar;%APP_HOME%\lib\slf4j-api-2.0.9.jar;%APP_HOME%\lib\api-2.0.jar;%APP_HOME%\lib\immutable-2.0.jar;%APP_HOME%\lib\fastutil-object-int-maps-8.5.3.jar;%APP_HOME%\lib\fastutil-int-object-maps-8.5.3.jar;%APP_HOME%\lib\fastutil-int-int-maps-8.5.3.jar;%APP_HOME%\lib\checker-qual-3.42.0.jar;%APP_HOME%\lib\netty-handler-proxy-4.1.103.Final.jar;%APP_HOME%\lib\netty-codec-http-4.1.103.Final.jar;%APP_HOME%\lib\netty-handler-4.1.103.Final.jar;%APP_HOME%\lib\netty-codec-haproxy-4.1.103.Final.jar;%APP_HOME%\lib\netty-codec-socks-4.1.103.Final.jar;%APP_HOME%\lib\netty-codec-4.1.103.Final.jar;%APP_HOME%\lib\netty-transport-classes-epoll-4.1.103.Final.jar;%APP_HOME%\lib\netty-transport-classes-kqueue-4.1.103.Final.jar;%APP_HOME%\lib\netty-transport-native-unix-common-4.1.103.Final.jar;%APP_HOME%\lib\netty-transport-4.1.103.Final.jar;%APP_HOME%\lib\error_prone_annotations-2.27.0.jar;%APP_HOME%\lib\fastutil-object-sets-8.5.3.jar;%APP_HOME%\lib\fastutil-int-sets-8.5.3.jar;%APP_HOME%\lib\netty-buffer-4.1.103.Final.jar;%APP_HOME%\lib\netty-resolver-4.1.103.Final.jar;%APP_HOME%\lib\netty-common-4.1.103.Final.jar;%APP_HOME%\lib\option-1.0.0.jar;%APP_HOME%\lib\examination-string-1.3.0.jar;%APP_HOME%\lib\examination-api-1.3.0.jar;%APP_HOME%\lib\fastutil-object-common-8.5.3.jar;%APP_HOME%\lib\fastutil-int-common-8.5.3.jar;%APP_HOME%\lib\fastutil-common-8.5.3.jar


@rem Execute engine
"%JAVA_EXE%" %DEFAULT_JVM_OPTS% %JAVA_OPTS% %ENGINE_OPTS%  -classpath "%CLASSPATH%" gg.afk.jvm.Main %*

:end
@rem End local scope for the variables with windows NT shell
if %ERRORLEVEL% equ 0 goto mainEnd

:fail
rem Set variable ENGINE_EXIT_CONSOLE if you need the _script_ return code instead of
rem the _cmd.exe /c_ return code!
set EXIT_CODE=%ERRORLEVEL%
if %EXIT_CODE% equ 0 set EXIT_CODE=1
if not ""=="%ENGINE_EXIT_CONSOLE%" exit %EXIT_CODE%
exit /b %EXIT_CODE%

:mainEnd
if "%OS%"=="Windows_NT" endlocal

:omega
